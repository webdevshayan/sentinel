// Routines — saved workflows that tell an agent when to run and what to do.
// Triggers: natural-language schedules ("every weekday at 8am", "every 2h",
// min interval 5 minutes like the reference product), webhooks (per-routine
// token + /api/hooks/{token}), and generic events (webhook payloads).
import { ensureDb } from "@/lib/db";
import { ulid, token } from "@/lib/ids";
import { newWebhookToken } from "@/lib/auth";

export interface Routine {
  id: string;
  user_id: string;
  agent_id: string;
  name: string;
  trigger_kind: "schedule" | "webhook";
  trigger: { everyMinutes?: number; at?: { h: number; m: number }; weekdays?: number[] };
  prompt: string;
  enabled: boolean;
  webhook_token: string;
  next_fire_at: number;
  last_run_at: number;
}

export interface ParsedSchedule {
  everyMinutes?: number;
  at?: { h: number; m: number };
  weekdays?: number[];
}

// Natural-language schedule parser — the Grok-Bot-style "every weekday at
// 8:00 AM" without cron syntax knowledge.
export function parseSchedule(input: string): ParsedSchedule {
  const s = input.toLowerCase().trim();
  const sched: ParsedSchedule = {};

  const interval = s.match(/every\s+(\d+)\s*(min|minute|minutes|hour|hours|hr|hrs|day|days|week|weeks)/);
  const simpleEvery = /\bevery\s+(minute|hour|day|week)\b/.exec(s);
  if (interval) {
    const n = Number(interval[1]);
    const unit = interval[2]!;
    const minutes =
      unit.startsWith("min") ? n
      : unit.startsWith("h") ? n * 60
      : unit.startsWith("day") ? n * 1440
      : n * 10080;
    sched.everyMinutes = Math.max(5, minutes); // product rule: minimum interval 5 minutes
  } else if (simpleEvery) {
    const unit = simpleEvery[1]!;
    sched.everyMinutes = unit === "minute" ? 5 : unit === "hour" ? 60 : unit === "day" ? 1440 : 10080;
  }

  const at = s.match(/at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
  if (at) {
    let h = Number(at[1]);
    const m = Number(at[2] ?? 0);
    const mer = at[3];
    if (mer === "pm" && h < 12) h += 12;
    if (mer === "am" && h === 12) h = 0;
    sched.at = { h, m };
  }

  if (/\bweekday|weekdays|workday\b/.test(s)) sched.weekdays = [1, 2, 3, 4, 5];
  else if (/\bweekend|weekends\b/.test(s)) sched.weekdays = [0, 6];
  else {
    const days: number[] = [];
    const names = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
    names.forEach((name, i) => {
      if (new RegExp(`\\b${name}s?\\b`).test(s)) days.push(i);
    });
    if (days.length > 0) sched.weekdays = days;
  }

  if (sched.everyMinutes === undefined && !sched.at) {
    // bare "daily" → 09:00; bare "every 2 hours" handled above
    if (/\bdaily\b|\bevery day\b/.test(s)) { sched.everyMinutes = 1440; sched.at = { h: 9, m: 0 }; }
    else if (/\bhourly\b/.test(s)) sched.everyMinutes = 60;
    else throw new Error(`could not parse schedule from "${input}" — try "every weekday at 8am" or "every 2 hours"`);
  }
  return sched;
}

const MIN_INTERVAL_MS = 5 * 60 * 1000; // product rule: schedules at least 5 minutes apart

export function nextFire(sched: ParsedSchedule, from: number): number {
  if (sched.everyMinutes !== undefined && !sched.weekdays) {
    return from + Math.max(MIN_INTERVAL_MS, sched.everyMinutes * 60_000);
  }
  // daily-at / weekdays-at model: fire when the wall clock matches
  let t = from + MIN_INTERVAL_MS;
  for (let i = 0; i < 8 * 24 * 12; i++) {
    const d = new Date(t);
    const dow = d.getUTCDay();
    if (!sched.weekdays || sched.weekdays.includes(dow)) {
      if (sched.at) {
        const h = d.getUTCHours(), m = d.getUTCMinutes();
        if (h === sched.at.h && m === sched.at.m && t > from + 30_000) return t;
      } else if (t > from + 30_000) {
        return t; // weekday-only interval
      }
    }
    t += MIN_INTERVAL_MS;
  }
  return from + 24 * 3600_000;
}

function rowToRoutine(row: Record<string, unknown>): Routine {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    agent_id: String(row.agent_id),
    name: String(row.name),
    trigger_kind: String(row.trigger_kind) as Routine["trigger_kind"],
    trigger: JSON.parse(String(row.trigger_json || "{}")),
    prompt: String(row.prompt),
    enabled: Number(row.enabled) === 1,
    webhook_token: String(row.webhook_token ?? ""),
    next_fire_at: Number(row.next_fire_at ?? 0),
    last_run_at: Number(row.last_run_at ?? 0),
  };
}

export async function createRoutine(
  userId: string,
  agentId: string,
  name: string,
  triggerKind: "schedule" | "webhook",
  scheduleText: string,
  prompt: string,
): Promise<Routine> {
  const db = await ensureDb();
  const trigger = triggerKind === "schedule" ? parseSchedule(scheduleText) : {};
  const id = ulid();
  const wht = triggerKind === "webhook" ? newWebhookToken() : "";
  const nf = triggerKind === "schedule" ? nextFire(trigger, Date.now()) : 0;
  await db.exec(
    "INSERT INTO sg_routines (id, user_id, agent_id, name, trigger_kind, trigger_json, prompt, enabled, webhook_token, next_fire_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)",
    [id, userId, agentId, name, triggerKind, JSON.stringify(trigger), prompt, wht, nf, Date.now()],
  );
  return rowToRoutine((await db.q("SELECT * FROM sg_routines WHERE id = ?", [id]))[0]!);
}

export async function listRoutines(userId: string, agentId?: string): Promise<Routine[]> {
  const db = await ensureDb();
  const rows = agentId
    ? await db.q("SELECT * FROM sg_routines WHERE user_id = ? AND agent_id = ? ORDER BY created_at DESC", [userId, agentId])
    : await db.q("SELECT * FROM sg_routines WHERE user_id = ? ORDER BY created_at DESC", [userId]);
  return rows.map(rowToRoutine);
}

export async function getRoutineByToken(wht: string): Promise<Routine | null> {
  const db = await ensureDb();
  const rows = await db.q("SELECT * FROM sg_routines WHERE webhook_token = ? AND enabled = 1", [wht]);
  return rows[0] ? rowToRoutine(rows[0]) : null;
}

export async function toggleRoutine(userId: string, id: string, enabled: boolean): Promise<void> {
  const db = await ensureDb();
  await db.exec("UPDATE sg_routines SET enabled = ? WHERE id = ? AND user_id = ?", [enabled ? 1 : 0, id, userId]);
}

export async function deleteRoutine(userId: string, id: string): Promise<void> {
  const db = await ensureDb();
  await db.exec("DELETE FROM sg_routines WHERE id = ? AND user_id = ?", [id, userId]);
}

export async function dueRoutines(now: number): Promise<Routine[]> {
  const db = await ensureDb();
  const rows = await db.q(
    "SELECT * FROM sg_routines WHERE enabled = 1 AND trigger_kind = 'schedule' AND next_fire_at > 0 AND next_fire_at <= ? LIMIT 10",
    [now],
  );
  return rows.map(rowToRoutine);
}

export async function reschedule(routine: Routine, from: number): Promise<void> {
  const db = await ensureDb();
  const nf = nextFire(routine.trigger, from);
  await db.exec("UPDATE sg_routines SET next_fire_at = ?, last_run_at = ? WHERE id = ?", [nf, from, routine.id]);
}

export function randomToken(): string {
  return token(24);
}
