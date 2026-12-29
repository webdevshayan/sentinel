<div align="center">

# sentinel

**Open-source always-on AI agents — the Grok-Bot model, on hardware you trust.**

Named agents with jobs, persistent memory, and a real browser. They work while
you sleep, they store files on *your* machine (VPS, Termux phone, Arch desktop)
or the cloud — your choice — and every AI key and browser key lives in a racing
pool so a dead key never delays an answer.

Built with the [tstack](https://github.com/t3dotgg/tstack) skill pack (MIT)
as the agents' built-in playbook.

</div>

---

## The model

| | |
|---|---|
| **Agents** | named teammates (`main`, `Bug Repro`, `Issue Drafter`, …) — each with its own persistent memory, goals, and journal |
| **Browser use + computer use** | drive a real browser: navigate, click, type, sign in, screenshot. Sessions come from HyperBrowser / Browserbase / Steel / your own browserless — with multi-key pools and provider fallback |
| **Persistent memory** | append-only lifetime journal + curated facts + open goals, injected into every call; keyword retrieval, nothing ever deleted |
| **Routines** | cron schedules (5-minute floor) + the 24/7 heartbeat; results pushed via ntfy |
| **Self-invocation** | agents queue tasks for their future selves, who wake with full context |
| **Vault** | hand a secret he can USE but never READ — sealed AES-256-GCM, TTL, one-time |
| **Files** | the user decides: Vercel Blob, their own box (VPS/Termux/desktop via `bridge/box-bridge.mjs`), any S3-compatible, or plain disk |
| **Multi-key AI** | OpenAI / Grok / OpenRouter / Gemini / Anthropic — comma-separated key pools; healthy keys race in **parallel**, first success wins, dead keys cool down instead of delaying anyone |

## Quick start (cloud)

```bash
git clone https://github.com/webdevshayan/sentinel && cd sentinel
vercel link && vercel env pull    # then set env vars from .env.example
```

Required: `SENTINEL_SECRET`, `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`
(`turso db create sentinel && turso db tokens create sentinel`).

Optional per taste: `OPENAI_API_KEYS=k1,k2`, `HYPERBROWSER_API_KEYS=...`,
`NTFY_TOPIC`, `FILES_BACKEND=box` + `BOX_URL`/`BOX_SECRET`.

## Quick start (your own box — VPS / Termux / Arch desktop)

```bash
git clone https://github.com/webdevshayan/sentinel && cd sentinel
SENTINEL_DB_PATH=./data/sentinel.db FILES_BACKEND=local npm run dev
# and to offer your disk to the cloud agents:
SENTINEL_SECRET=... node bridge/box-bridge.mjs
```

Same schema, same code: libSQL on the cloud, plain SQLite file on your box.

## 24/7

`deploy-sentinel` workflow deploys on every push to `main`; `sentinel-heartbeat`
hits `/api/tick` every 15 minutes (Vercel's own cron is a once-a-day floor on
Hobby). The tick: process chat jobs → wake self-invocations → run due routines
→ proactive self-review (one honest message or deliberate silence).

## API

All endpoints except `/health` require `X-Sentinel-Secret` (or Bearer):
`/api/presence` · `/api/agents` · `/api/chat` · `/api/jobs/:id` ·
`/api/conversations/:id` · `/api/routines` · `/api/vault` · `/api/files` ·
`/api/keys` · `/api/browser/state|control|op` · `/api/memory` · `/api/skills` ·
`/api/spawn` · `/api/standby` · `/api/tick`.

## Attribution

The bundled skill pack in `skills/` is [tstack](https://github.com/t3dotgg/tstack)
by Theo Browne — MIT, vendored with its license in `vendor/tstack/`.

## License

MIT — © Shayan Ali Jalbani.
