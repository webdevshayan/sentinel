---
name: sentinel-deploy
description: Ship Sentinel end-to-end — Vercel prod deploy, env validation, heartbeat wiring, and the post-deploy smoke checklist. Use when deploying Sentinel or debugging a broken deployment.
---

# Sentinel deploy skill

1. **Env contract first.** The brain refuses to boot honestly: `GET /api/health` must return
   `persistent:true` and `secretsConfigured:true`. Required: `DATABASE_URL` (libsql:// Turso or
   postgres://), `SESSION_SECRET`, `ENCRYPTION_KEY`, `CRON_SECRET`. Missing any → fix before deploying.
2. **Migrations are automatic** (schema auto-applies on boot, `migrations/<dialect>/`). For manual
   control: `npm run migrate`.
3. **Deploy path**: `vercel link` → `vercel env pull` sanity check → `vercel build --prod` →
   `vercel deploy --prebuilt --prod`. The `deploy-server` workflow does this on every push to `main`
   (main-only policy — never deploy from branches).
4. **The 24/7 pulse**: Vercel Hobby cron is a daily floor only. The real heartbeat is the
   `heartbeat` GitHub Action pinging `POST {HEARTBEAT_URL}/api/tick` with
   `Authorization: Bearer $HEARTBEAT_TICK_SECRET` every 5 minutes. After any deploy, check the last
   workflow run is green and `/api/tick` returns `{"ran":...}`.
5. **Smoke checklist after deploy** (in order): `/api/health` → register a throwaway account →
   add provider+key → one chat turn → one `[TEST:tool:memory.write]` turn → `/api/tick` → delete the
   throwaway account data. All must pass before announcing the deploy.

## Hard rules

- Never deploy with `SESSION_SECRET` unset (dev fallback prints a warning in `/api/health`).
- Never commit secrets; secrets live in `.secrets/` (chmod 600) and Vercel env vars only.
- Nodes (user hardware) are registered per-account in the UI, never in code.
