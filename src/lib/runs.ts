// Run history — every routine execution and agent action trail, inspectable.
import { ensureDb } from "@/lib/db";
import { ulid } from "@/lib/ids";

export interface Run {
  id: string;
  user_id: string;
  routine_id: string;
  agent_id: string;
  trigger: string;
  status: "running" | "success" | "failed";
  steps: { step: string; ok: boolean; ms?: number; output?: string }[];
  result: string;
  error: string;
  started_at: number;
  finished_at: number;
}

export async function createRun(userId: string, routineId: string, agentId: string, trigger: string): Promise<Run> {
  const db = await ensureDb();
  const id = ulid();
  await db.exec(
    "INSERT INTO sg_runs (id, user_id, routine_id, agent_id, trigger, status, steps, started_at) VALUES (?, ?, ?, ?, ?, 'running', '[]', ?)",
    [id, userId, routineId, agentId, trigger, Date.now()],
  );
  return { id, user_id: userId, routine_id: routineId, agent_id: agentId, trigger, status: "running", steps: [], result: "", error: "", started_at: Date.now(), finished_at: 0 };
}

export async function finishRun(runId: string, status: "success" | "failed", result: string, steps: { step: string; ok: boolean; ms?: number; output?: string }[]): Promise<void> {
  const db = await ensureDb();
  await db.exec("UPDATE sg_runs SET status = ?, result = ?, error = ?, steps = ?, finished_at = ? WHERE id = ?", [
    status,
    result.slice(0, 4000),
    status === "failed" ? steps.filter((s) => !s.ok).map((s) => s.step + (s.output ? `: ${s.output}` : "")).join("; ").slice(0, 2000) : "",
    JSON.stringify(steps),
    Date.now(),
    runId,
  ]);
}

export async function listRuns(userId: string, routineId?: string, limit = 50): Promise<Run[]> {
  const db = await ensureDb();
  const rows = routineId
    ? await db.q("SELECT * FROM sg_runs WHERE user_id = ? AND routine_id = ? ORDER BY started_at DESC LIMIT ?", [userId, routineId, limit])
    : await db.q("SELECT * FROM sg_runs WHERE user_id = ? ORDER BY started_at DESC LIMIT ?", [userId, limit]);
  return rows.map((r) => ({
    id: String(r.id),
    user_id: String(r.user_id),
    routine_id: String(r.routine_id),
    agent_id: String(r.agent_id),
    trigger: String(r.trigger),
    status: String(r.status) as Run["status"],
    steps: JSON.parse(String(r.steps || "[]")),
    result: String(r.result ?? ""),
    error: String(r.error ?? ""),
    started_at: Number(r.started_at),
    finished_at: Number(r.finished_at ?? 0),
  }));
}
