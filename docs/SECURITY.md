# Security model

## What agents can never do without consent

1. High-risk operations (shell on your hardware, using vault credentials, anything touching
   checkout/payment URLs) are **blocked at the execution choke point** and become plain-language
   approval cards. Auto Review — an independent model pass — classifies every sensitive action and
   can raise the risk level, never lower it.
2. "Always allow" is per-action-type, user-granted, revocable ("revert to ask"). "Deny" ends the op.
3. Approved ops run exactly once, with the result posted back into the agent thread.

## Secrets

- Vault items, AI keys, browser keys, node secrets, connector tokens: AES-256-GCM sealed at rest
  (`ENCRYPTION_KEY` via scrypt-derived keys). Plaintext exists only server-side, op-scoped.
- No API returns secret values. Vault listings are labels only. Audit metadata is redacted
  (`pass|secret|token|key|card` fields).
- Session cookies are HMAC-signed (HttpOnly, SameSite=Lax, Secure in production), 30-day TTL.
  Passwords are scrypt-hashed (N=16384).
- Never commit secrets. Sandbox dev secrets live in `.secrets/` (chmod 600, outside git).

## Isolation

- Every query filters by `user_id` (see `skills/sentinel-agent-review/SKILL.md` — the authz matrix
  checklist guards every new route).
- One shared computer per account, per-agent memory and threads: agent data is agent-scoped in the
  same tables.
- Rate limits: auth (10/min/IP), chat (20/min/user), computer ops (30/min/user).

## Node agent (your hardware)

- Bearer-secret auth with timing-safe comparison; secrets never logged (startup prints a sha256
  fingerprint only).
- All fs paths resolve inside `SENTINEL_NODE_HOME` — traversal and symlink escapes are rejected
  (tested in `node-agent/node-agent.js`).
- Shell is opt-in (`ALLOW_SHELL=1`), hard-timeout, 1MB output caps, blocklist for destructive
  commands. Bind 127.0.0.1 by default; public exposure expects HTTPS (Cloudflare Tunnel/Caddy).
- You can revoke a node by deleting it in the UI (server forgets the sealed secret) or killing the
  process on the machine.

## Audit

Append-only `sg_audit`: every op, approval decision, auth event, tick. Readable in the UI. This is
the accountability layer the reference product's own research flagged as the tension point between
autonomy and permission enforcement — we log first and act second, in that order, always.
