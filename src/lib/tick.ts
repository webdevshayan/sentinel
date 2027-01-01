// The tick — Sentinel's 24/7 heartbeat. Called by Vercel Cron (daily floor),
// the GitHub Actions heartbeat every 5 minutes (the real pulse), and any
// external pinger. Idempotent and cheap when there is nothing to do.
//
//   1. Fire due routines (schedule triggers, min interval 5 minutes).
//   2. Consume webhook events that arrived since the last tick and run their
//      routines.
//   3. Probe rate-limited AI keys out-of-band so recovery NEVER waits inside a
//      user request — this is the other half of the zero-delay key pool.
//   4. Re-check storage node health.
import { ensureDb } from "@/lib/db";
import { dueRoutines, reschedule, getRoutineByToken } from "@/lib/routines";
import { listProviderKeys, probeKey, markSuccess, markFailure } from "@/lib/keypool";
import { open } from "@/lib/crypto";
import { runTurn } from "@/lib/agent";
import { createRun, finishRun } from "@/lib/runs";
import { listNodes, nodeCall } from "@/lib/nodes";
import { audit } from "@/lib/audit";

export interface TickResult {
  ran: number;
  runs: string[];
  keysProbed: number;
  keysRecovered: number;
  nodesChecked: number;
  webhookEvents: number;
  skippedReason?: string;
}

export async function tick(userId?: string): Promise<TickResult> {
  const db = await ensureDb();
  const now = Date.now();
  const result: TickResult = { ran: 0, runs: [], keysProbed: 0, keysRecovered: 0, nodesChecked: 0, webhookEvents: 0 };

  // de-dup concurrent ticks across serverless instances
  const lockKey = `tick.${Math.floor(now / 60_000)}`;
  // Claim the minute atomically (INSERT .. DO NOTHING): a read-only "done"
  // check let two concurrent ticks both pass and run everything twice.
  const claim = await db.q(
    "INSERT INTO sg_tick_state (key, value) VALUES (?, 'running') ON CONFLICT (key) DO NOTHING RETURNING key",
    [lockKey],
  );
  if (claim.length === 0) {
    return { ...result, skippedReason: "already ticked this minute" };
  }

  // 1. due routines (optionally scoped to one user)
  const routines = await dueRoutines(now);
  for (const routine of routines) {
    if (userId && routine.user_id !== userId) continue;
    const run = await createRun(routine.user_id, routine.id, routine.agent_id, "schedule");
    result.runs.push(run.id);
    try {
      const agentRows = await db.q("SELECT * FROM sg_agents WHERE id = ? AND user_id = ?", [routine.agent_id, routine.user_id]);
      const agentRow = agentRows[0];
      if (!agentRow) throw new Error("agent missing");
      const turn = await runTurn(
        {
          id: String(agentRow.id),
          user_id: String(agentRow.user_id),
          name: String(agentRow.name),
          job: String(agentRow.job),
          is_primary: Number(agentRow.is_primary ?? 0),
        },
        routine.user_id,
        [],
        `[routine: ${routine.name}] ${routine.prompt}`,
        { runId: run.id },
      );
      await finishRun(run.id, "success", `agent replied: ${turn.reply.slice(0, 2000)}`, [
        { step: "routine", ok: true, ms: turn.ms },
      ]);
      result.ran += 1;
    } catch (err) {
      await finishRun(run.id, "failed", "", [{ step: "routine", ok: false, output: err instanceof Error ? err.message : "routine failed" }]);
    }
    await reschedule(routine, now);
  }

  // 2. webhook events waiting for their routine
  const events = await db.q("SELECT * FROM sg_webhook_events WHERE consumed = 0 ORDER BY created_at LIMIT 20");
  for (const ev of events) {
    const wht = String(ev.token);
    const routine = await getRoutineByToken(wht);
    await db.exec("UPDATE sg_webhook_events SET consumed = 1 WHERE id = ?", [String(ev.id)]);
    result.webhookEvents += 1;
    if (!routine || (userId && routine.user_id !== userId)) continue;
    const run = await createRun(routine.user_id, routine.id, routine.agent_id, "webhook");
    result.runs.push(run.id);
    try {
      const agentRows = await db.q("SELECT * FROM sg_agents WHERE id = ? AND user_id = ?", [routine.agent_id, routine.user_id]);
      const agentRow = agentRows[0];
      if (!agentRow) throw new Error("agent missing");
      const payload = String(ev.payload ?? "{}").slice(0, 6000);
      const turn = await runTurn(
        {
          id: String(agentRow.id),
          user_id: String(agentRow.user_id),
          name: String(agentRow.name),
          job: String(agentRow.job),
          is_primary: Number(agentRow.is_primary ?? 0),
        },
        routine.user_id,
        [],
        `[routine: ${routine.name}] [webhook payload] ${payload}\n\n${routine.prompt}`,
        { runId: run.id },
      );
      await finishRun(run.id, "success", `agent replied: ${turn.reply.slice(0, 2000)}`, []);
      result.ran += 1;
    } catch (err) {
      await finishRun(run.id, "failed", "", [{ step: "webhook", ok: false, output: err instanceof Error ? err.message : "webhook routine failed" }]);
    }
  }

  // 3. key probes — recover limited/error keys out-of-band
  const userFilter = userId ? [userId] : (await db.q("SELECT DISTINCT user_id FROM sg_provider_keys LIMIT 200")).map((r) => String(r.user_id));
  for (const uid of userFilter) {
    try {
      const { listAiProviders } = await import("@/lib/llmProviders");
      const providers = await listAiProviders(uid);
      for (const provider of providers) {
        const keys = await listProviderKeys(uid, provider.id);
        for (const key of keys) {
          if (key.status === "healthy" || key.status === "disabled") continue;
          if (key.status === "limited" && key.limited_until > now) continue; // still cooling down
          result.keysProbed += 1;
          let apiKey = "";
          try {
            apiKey = open(key.key_enc);
          } catch {
            // sealed under a different/rotated server secret — unrecoverable here
            await markFailure(key.id, 401, "key blob does not match the current server secret — re-add it");
            continue;
          }
          const probe = await probeKey(provider.base_url, apiKey);
          if (probe.ok) {
            await markSuccess(key.id);
            result.keysRecovered += 1;
          } else if (probe.status === 401 || probe.status === 403) {
            await markFailure(key.id, probe.status, probe.message);
          } else {
            await markFailure(key.id, probe.status === 429 ? 429 : 500, probe.message);
          }
        }
      }
    } catch (probeErr) {
      // one user's pool must never kill the heartbeat
      console.error("[sentinel] tick probe failed for user:", probeErr);
    }
  }

  // 4. node health
  const nodeFilter: { id: string; user_id: string }[] = userId
    ? (await listNodes(userId)).map((n) => ({ id: n.id, user_id: userId }))
    : (await db.q("SELECT id, user_id FROM sg_nodes LIMIT 100")).map((r) => ({ id: String(r.id), user_id: String(r.user_id) }));
  for (const node of nodeFilter.slice(0, 20)) {
    result.nodesChecked += 1;
    await nodeCall(node.user_id, node.id, "/health", {}, 8_000);
  }

  await db.exec(
    "INSERT INTO sg_tick_state (key, value) VALUES (?, 'done') ON CONFLICT (key) DO UPDATE SET value = 'done'",
    [lockKey],
  );
  await audit(userId ?? "system", "system", "tick", "", { ...result });
  void db2cleanup(db);
  return result;
}

// keep the adapter reference honest for future cleanup hooks
function db2cleanup(_db: unknown): void {
  /* noop */
}
