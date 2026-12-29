<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

<!-- END:nextjs-agent-rules -->

## Sentinel house rules

- Stack: Next.js 16 App Router + TypeScript strict + plain-CSS design tokens (no Tailwind). Route handlers use Web `Request`/`Response` with `export const dynamic = "force-dynamic"`.
- Data layer: dialect-neutral SQL through `src/lib/db.ts` (`?` placeholders, ULID TEXT ids, JSON-as-TEXT, epoch-ms BIGINTs). Turso (`libsql://`) and Postgres (`postgres://`) both drive it — never write engine-specific SQL at call sites.
- Auth: every API route calls `requireUser(request)`; machine endpoints use `requireBearer`. Consent-first: high-risk ops flow through `computer.executeOp` and the approvals gate. See `skills/sentinel-agent-review/SKILL.md` before touching `src/lib`.
- Agent skills: tstack-style `skills/*/SKILL.md` files are the operating manual for deploy/review/incident work — read the relevant one before its task.
- Secrets: never in the repo. Local dev secrets live in `.secrets/` (chmod 600, outside git); production secrets live in Vercel env vars and GitHub Actions secrets.
- Verification before declaring done: `npx tsc --noEmit`, `npm run build`, and the local tool-pipeline smoke (memory.write executes, shell.exec gates, approval bypass runs once).
