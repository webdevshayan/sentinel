---
name: sentinel-incident
description: Diagnose a live Sentinel incident — agents not firing, keys exhausted, nodes offline, approvals stuck. Use when something in production is broken and you need the fastest path to the cause.
---

# Sentinel incident skill

Symptom-driven triage, in the order that usually resolves it:

1. **"Agents/routines aren't running"** → the heartbeat died, not the app. Check the `heartbeat`
   workflow's last runs; then `POST {HEARTBEAT_URL}/api/tick` with the secret and read the JSON:
   `ran` counts routine fires, `skippedReason:"already ticked this minute"` means dedup, not failure.
   Routines have `next_fire_at` — a paused (`enabled=0`) routine never fires; a misparsed schedule
   throws at creation time, not at fire time.
2. **"Every chat fails with no healthy AI keys"** → all keys limited/disabled. Read
   `GET /api/providers`: statuses tell the story. Probes run out-of-band on every tick; a disabled
   key (401/403) stays dead until replaced — add another key/account (the pool exists precisely so
   one exhausted account never blocks work).
3. **"Node offline / files fail"** → `GET /api/nodes` shows status. Run node-agent with the SAME
   `NODE_SECRET`; check HTTPS (serverless → node calls must be https; http only works locally).
   Path errors mean the path escaped `SENTINEL_NODE_HOME` — that is the security model working.
4. **"Approvals stuck pending"** → they wait for a human by design. Executing an approval runs the
   stored op immediately (`approved: true` bypass); if it failed, the error is posted to the agent
   thread — read the thread tail before re-firing.
5. **"Internal error everywhere"** → check `/api/health`: `persistent:false` means the DB URL is
   wrong/unreachable. Postgres + epoch-ms values require BIGINT columns — the migration files are
   the source of truth; do not hand-edit tables.

Write the incident note as: symptom → root cause → fix → which checklist item now guards it
(append it to `sentinel-agent-review` if a new invariant is discovered).
