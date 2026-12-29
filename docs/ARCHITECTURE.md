# Architecture

Sentinel is a clean-room implementation of the "agent with a computer" product model: named AI
teammates with persistent memory, a shared computer, routines on a 24/7 heartbeat, a vault agents
can use but never leak, and approval gates before anything sensitive. Verified reference facts
(`docs.grok.com`, December 2026): the grok-4.7 model (500k prompt window, $2/$0.50/$6 per 1M under
200k prompt, $4/$1/$12 above, reasoning efforts low/medium/high/xhigh), an OpenAI-compatible API at
`https://api.grok.com/v1`, cron-style schedules, an independent auto-review classifier governing
shell/MCP/fetch autonomy, and team/enterprise sharing. Everything else in this repo is our own
engineering. No proprietary code anywhere.

## The read-only brain, the remote hands

The brain is serverless (Vercel, read-only FS). Every capability is orchestration-over-protocol:

```
browser (Expo APK) ──┐
web UI ──────────────┼─► Next.js API (Vercel) ──► Turso/Postgres (state)
node-agent (VPS ─────┘         │                  Vercel Blob (file fallback)
 Termux / Arch)                ├─► CDP over WSS (Browserbase or any CDP endpoint)  = browser use
                               ├─► node-agent HTTP (bearer)                        = computer use + files
                               └─► OpenAI-compatible chat with the key pool        = the mind
```

- **Browser use**: `src/lib/cdp.ts` is a hand-rolled CDP client over WebSocket (navigate, extract,
  click, type, screenshot, eval). `browser.ts` acquires sessions from Browserbase (multi-key) or
  any CDP URL and marks per-key health with the same breaker as the AI pool. Without any provider,
  agents degrade to http-only fetches and say so.
- **Computer use + files**: never executed in the serverless brain. Ops route to the user's
  registered node (`node-agent/`: fs + shell + optional local Playwright) or Vercel Blob for files.
  This is the user-decided storage story: VPS, Termux phone, or Arch desktop.
- **The mind**: any OpenAI-compatible endpoint. No model picker by design — the account's provider
  pool decides.

## The zero-delay key pool (`src/lib/keypool.ts`)

Persistent health ledger per key: `healthy | limited(until) | error(cooldown) | disabled`.
- Recovery is clock math — a key whose reset instant has passed flips healthy with zero requests.
- Selection = least-recently-used among healthy keys only. Dead keys never get attempted first.
- A failing call marks the key (429 → limited, 401/403 → disabled, else 60s cooldown) and the next
  healthy key serves the same request. The 5-minute tick probes exhausted keys out-of-band, so the
  first user call of the day lands on a known-good key.

## Consent-first safety

`computer.executeOp` is the single choke point: risk classification → Auto Review (an independent
cheap model pass that can raise risk, never lower it) → approval card in plain language unless a
pre-approved rule exists. Approval decisions execute the stored op once (`approved: true` bypass
exists only on the approvals route) and post the result to the agent thread. Everything — ops,
approvals, turns, key probes — lands in an append-only audit log. Secrets at rest are AES-256-GCM
sealed; vault values are never returned by any API, only consumed op-scoped server-side.

## Routines and the heartbeat

Natural-language schedules parse to `{everyMinutes, at:{h,m}, weekdays}` with a 5-minute minimum
granularity (our own floor — the reference product uses cron fields; we chose human schedules for
the MVP and webhooks for events). `tick` fires due routines, consumes webhook events, probes keys,
and checks node health. Idempotent per-minute via `sg_tick_state`. Drivers: GitHub Actions every
5 minutes (the real pulse), Vercel Cron daily (the Hobby floor), webhook deliveries (opportunistic
inline tick).

## Data

18 `sg_*` tables, dual-dialect migrations (`migrations/sqlite` for Turso, `migrations/postgres`),
ULID ids, JSON-as-TEXT, epoch-ms BIGINTs. `src/lib/db.ts` is the only engine-aware file.

## MVP boundaries (honest)

Team/org workspaces, voice calls, meeting participation, and in-chat checkout are not in this
version; webhook triggers + Pages + the cart page cover the closest needs. Command-based MCP
transports belong on nodes, not serverless. Roadmap items are sized in the repo issues.
