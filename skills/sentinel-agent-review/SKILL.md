---
name: sentinel-agent-review
description: Security and correctness review pass for Sentinel changes — authz matrix, consent gating, key-pool invariants, secret handling. Use before merging anything touching src/lib or the API.
---

# Sentinel agent-review skill

Run this checklist on the diff. Any unchecked box blocks the merge.

## Authorization matrix

- [ ] Every new route under `src/app/api/` calls `requireUser(request)` (or `requireBearer` for machine endpoints with a per-resource token).
- [ ] Every query that reads or writes user data filters by `user_id` — cross-tenant reads are the #1 bug class here.
- [ ] Dynamic route params resolve ownership before use (`ownAgent`, `SELECT ... WHERE user_id = ?`).

## Consent gating

- [ ] New ops in `computer.ts` get a `classifyRisk` verdict. Shell/vault/checkout-like ops must be `high`.
- [ ] High-risk ops are blocked unless `ruleFor` says `always_allow` OR the caller passes `approved: true` — and ONLY the approvals route may pass that flag.
- [ ] `opSummary` describes the action in plain language (approval cards are the UX).

## Key-pool invariants

- [ ] Selection never probes the network (clock-math recovery only).
- [ ] Failures mark keys via `markFailure` with the right class (429 → limited, 401/403 → disabled, else 60s cooldown).
- [ ] No key material ever appears in responses, logs, or audit meta (`redact()` stays in the path).

## Secrets & storage

- [ ] Anything sensitive at rest goes through `seal()` (AES-256-GCM). Plaintext only server-side, op-scoped.
- [ ] Node calls pass through path-containment on the agent side; never trust client paths.
- [ ] Audit log records every approval decision and every op.

## Regression-proofing

- [ ] `npx tsc --noEmit` clean; `npm run build` green.
- [ ] The tool-call pipeline smoke (memory.write executes; shell.exec gates; approval bypass executes once) still passes locally.
