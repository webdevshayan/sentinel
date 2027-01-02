<div align="center">

# Sentinel

**Always-on AI teammates with a shared cloud computer — the open-source, clean-room take on the "agent with a computer" model.**

Browser use + computer use from a read-only serverless brain · persistent per-agent memory ·
natural-language routines on a 24/7 heartbeat · a vault agents can use but never leak ·
**your files on your own VPS, Termux phone, or Arch desktop** ·
multi-provider, multi-key AI with zero-delay selection.

[Deploy](docs/DEPLOY.md) · [Architecture](docs/ARCHITECTURE.md) · [Security](docs/SECURITY.md) · [Node agent](node-agent/README.md)

</div>

---

## Why this exists

Chatbots answer questions. Sentinel agents **do the work**: they sign into websites, fill forms, run
shell commands on machines you own, write reports into Pages, remember your preferences between
sessions, and keep working on a 5-minute heartbeat while your laptop is closed — then ask before
anything sensitive.

This is a clean-room implementation of the Grok-Bot-class product architecture (one shared computer
per account, per-agent memory, routines, vault, approval gates, templates) with zero proprietary
code. MIT licensed, forkable, self-hostable.

## What's inside

| Piece | What it is |
|---|---|
| `src/` | the brain: Next.js 16 app + API — agents, chat with real tool use, routines, vault, approvals, pages, templates, MCP connectors, audit log |
| `src/lib/keypool.ts` | **the multi-provider / multi-key AI pool**: persistent health ledger, LRU among healthy keys, same-request failover, out-of-band probe — a dead account never delays the first successful call |
| `src/lib/cdp.ts` + `browser.ts` | **browser use**: raw CDP-over-WebSocket driver; works with Browserbase (add N keys/accounts) or any CDP endpoint |
| `node-agent/` | **computer use + file storage on your hardware**: one zero-dependency Node file for VPS / Termux / Arch — Sentinel is read-only by design, execution happens remotely |
| `mobile/` | Expo APK — agents list, chat with approval cards, routines, run history |
| `migrations/` | dual-dialect schema: SQLite/Turso + Postgres; ULID ids, JSON-as-TEXT, epoch-ms — flip `DATABASE_URL` between engines with zero code change |

## The zero-delay key contract

Adding more keys must never make the first successful call slower. Sentinel guarantees it three ways:

1. **Clock-math recovery** — a key whose rate-limit reset instant has passed is healthy again without any request.
2. **Healthy-only selection**, the pool picks the least-recently-used *healthy* key; dead keys are never tried.
3. **Same-request failover**, if a call still fails (429/quota), that key is marked with the provider's own reset hint and the next healthy key serves the *same* request. The 5-minute heartbeat probes exhausted keys out-of-band so recovery is pre-warmed.

The same breaker governs browser provider keys.

## Consent-first safety

- Approval cards in plain language ("use saved credentials github-work") before anything sensitive runs.
- **Auto Review** — an independent model pass classifies every sensitive action; it can raise risk, never lower it.
- "Always allow" pre-approves recurring action types; "Deny" ends it.
- Everything lands in an append-only audit log. Secrets are sealed with AES-256-GCM and never returned by any API.

## Quick start

```bash
git clone https://github.com/webdevshayan/sentinel && cd sentinel
cp .env.example .env          # DATABASE_URL + SESSION_SECRET + CRON_SECRET
npm ci && npm run dev         # schema auto-migrates on boot
# → http://localhost:3000
```

Full deploy (Vercel + Turso + heartbeat + APK): [docs/DEPLOY.md](docs/DEPLOY.md).

## Behind the code

This project is built AI-assisted, and the git history shows it: some commits were written by coding agents working from a task plan, and the issue tracker mixes agent-opened plan items with human review findings. What stays human: the direction, the tradeoffs, and the sign-off on what ships. Security incidents are documented in docs/SECURITY.md rather than scrubbed.

## License

[MIT](LICENSE) — © Shayan Ali Jalbani. Clean-room: no proprietary code from any reference product.
