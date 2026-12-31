# Deploy Sentinel

Three pieces: the brain on Vercel, the heartbeat on GitHub Actions, and (optional but recommended)
a node-agent on hardware you own for file storage + shell.

## 1. Database

Turso is the native driver; Postgres also works (the schema has both dialects).

**Turso (recommended):** install Turso on the Vercel Marketplace for this project (one-time browser
acceptance of Turso's terms), or create a database at turso.tech and set:

```
DATABASE_URL=libsql://your-db-your-org.turso.io
TURSO_AUTH_TOKEN=eyJ…        # only needed for Turso
```

**Postgres alternative:** any Neon/Supabase/Postgres URL in `DATABASE_URL` works with zero code
change — the driver is auto-detected. Schema auto-applies on first boot.

## 2. Vercel (brain)

```bash
cd sentinel
vercel link                 # or: vercel link --project sentinel
vercel env add DATABASE_URL           # paste libsql://… or postgres://…
vercel env add TURSO_AUTH_TOKEN       # if Turso
vercel env add SESSION_SECRET         # openssl rand -hex 32
vercel env add ENCRYPTION_KEY         # openssl rand -hex 32
vercel env add CRON_SECRET            # openssl rand -hex 24 — the tick password
vercel deploy --prod
```

Optional: connect a Blob store (Vercel → Storage → Blob → connect to `sentinel`) so agent files
have a managed fallback when no node is registered.

`vercel.json` registers a daily cron on `/api/tick` — on Hobby that is a floor, not the pulse.

## 3. Heartbeat (the real 24/7 pulse)

GitHub Actions pings `/api/tick` every 5 minutes (matches the routine granularity). In the repo:
**Settings → Secrets → Actions**, add:

| Secret | Value |
|---|---|
| `VERCEL_TOKEN` | a Vercel token scoped to this project (deploy-server workflow) |
| `VERCEL_ORG_ID` | from `.vercel/project.json` after `vercel link` |
| `VERCEL_PROJECT_ID` | same file |
| `HEARTBEAT_URL` | `https://your-sentinel.vercel.app` |
| `HEARTBEAT_TICK_SECRET` | the same value as `CRON_SECRET` |

Push to `main` → `deploy-server` builds and deploys (main-only policy), `heartbeat` starts pulsing.

## 4. Node agent (files + shell on YOUR hardware)

```bash
git clone https://github.com/webdevshayan/sentinel && cd sentinel/node-agent
./install.sh                 # generates NODE_SECRET, creates SENTINEL_NODE_HOME
node node-agent.js           # local test on :8787
```

Expose it over HTTPS (Cloudflare Tunnel: `cloudflared tunnel --url http://localhost:8787`, or Caddy
reverse proxy, or a VPS with Caddy). Then in the Sentinel UI: **Your hardware** → register name +
https URL + NODE_SECRET → "files → here". Termux quickstart and systemd units are in
[node-agent/README.md](../node-agent/README.md).

## 5. Keys (bring your own)

In the UI: **AI keys** → add any OpenAI-compatible provider (`https://api.grok.com/v1`,
OpenRouter, a self-hosted vLLM) + as many keys/accounts as you have. **Browser keys** → Browserbase
accounts (each key = its own quota; the pool round-robins by health). Agents pick working keys
instantly — see the README's zero-delay contract.

## 6. Mobile APK

The `build-apk` workflow (manual dispatch or a `v*` tag matching `mobile/app.json`) runs the
Expo app through prebuild + Gradle, signs it with the project's release key (Actions secrets
`ANDROID_KEYSTORE_*`), verifies the signer, and publishes `Sentinel-<version>.apk` as a GitHub
Release. Point the app's Setup screen at your deployed URL. Details: `mobile/README.md`.

## Verification ritual

After every deploy: `/api/health` (`persistent:true`, `secretsConfigured:true`) → one chat turn →
`/api/tick` with the secret → `heartbeat` run green. `skills/sentinel-deploy/SKILL.md` has the
full checklist.
