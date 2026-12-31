#!/usr/bin/env node
// e2e.mjs — zero-dependency end-to-end test runner for Sentinel
// (Next.js 16 App Router rewrite; audited tree, git 5e5788c).
//
//   node dev-tools/e2e.mjs [sentinelPort=9100]        (mock port: E2E_MOCK_PORT, default 9911)
//
// Spawns two children, both killed (whole process group) in a finally block:
//   · sentinel — `npm run start` with cwd = the repo root (one level up from
//     dev-tools) and a MINIMAL env (no host leakage), PORT=<argv[2]||9100>,
//     DATABASE_URL=file:/tmp/sentinel-e2e-<pid>/s.db  (migrations auto-apply
//     from migrations/sqlite/ on first request),
//     SESSION_SECRET=e2e-session-secret, CRON_SECRET=e2e-cron-secret,
//     SENTINEL_BROWSER_DEFAULT="", NEXT_TELEMETRY_DISABLED=1.
//     All state lives in /tmp; nothing outside is touched.
//   · mock provider — dev-tools/mock-provider.mjs on :9911 with
//     MOCK_SCRIPT=tools and MOCK_FAIL_WITH=429, so the FIRST request per
//     Bearer key is rejected and Sentinel's same-request key failover is
//     forced on the very first provider call.
// Waits for GET /api/health to answer (up to 30s) before testing.
//
// ---------------------------------------------------------------------------
// ADAPTATIONS TO THE REAL CODE (the task's T1..T8 assumed the pre-audit tree —
// X-Sentinel-Secret header auth, a job queue with message coalescing, a gork
// /v1 compat catch-all, env key pools, and a skills HTTP route. None of those
// exist in the audited rewrite, so every deviation below is real behavior):
//   · AUTH  — auth is a signed session cookie (HMAC over <userId>.<exp> with
//     SESSION_SECRET, src/lib/crypto.ts), obtained through the real
//     POST /api/auth?mode=register / login handshake. There is no
//     X-Sentinel-Secret. /api/health is always open; everything else 401s.
//   · DB    — no SENTINEL_DB_PATH file-SQLite mode anymore; DATABASE_URL
//     (libsql://, file:, or postgres://) is required and migrations run
//     automatically. We point it at /tmp.
//   · KEYS  — no env key pools (OPENAI_API_KEYS / SENTINEL_BASE_URL_OPENAI /
//     SENTINEL_MODEL_OPENAI are gone). Providers+keys are DB rows created
//     through POST /api/providers; the task's three keys become
//     sk-key-one/two/three in the real pool.
//   · T1  health + auth: GET /api/health (open) → {status:"ok",service:"sentinel"};
//         /api/agents without a session → 401; register+login → cookie;
//         with session → 200. (The task's "presence/awake" endpoint is gone.)
//   · T2  agents: POST /api/agents {name,job} → 201; GET lists it plus the
//         auto-created "Primary" agent (registerUser ensures one).
//   · T3  chat honest failure + key-pool bookkeeping + recovery — REPLACES the
//         old coalescing test: the rewrite chats synchronously via
//         POST /api/agents/[id]/chat (runTurn in src/lib/agent.ts); there is no
//         job queue, no queued/terminal job states, and no coalescing to
//         assert. Kept from the task's spirit: (a) the provider round-trip
//         DOES happen and (a') conversations===1 && requests===2 (one tool
//         round + one final) is asserted on the working chat. Flow: with the
//         mock trap armed, one chat call walks all 3 keys → honest failure
//         (server log: "all keys failed"; mock /stats: requests===0, every key
//         visible in byKey); then /disarm + POST /api/keys/[id]/probe recovers
//         every key; then a chat returns reply "MOCK_FINAL" with
//         conversations===1, requests===2.
//   · T4  vault: POST /api/vault {label,kind,data} → 201 (the old
//         {label,value,ttlSeconds} shape is gone; no TTL/one-time). GET lists
//         labels only, never values; /api/agents/[id]/memory carries no
//         plaintext; DELETE /api/vault?id= → {ok:true}.
//   · T5  files: GET /api/settings/files-target reports the backend; the only
//         backends are a registered storage node or Vercel Blob — there is no
//         local-disk mode, so with neither configured POST /api/files fails
//         honestly (500) and the test accepts either the honest failure or a
//         real write (201 {written}).
//   · T6  routines: schedules are natural language ("every 15 minutes");
//         5-field cron is NOT parsed anymore → 400. DELETE → {ok:true}.
//   · T7  gork-compat REPLACED: /v1/*, root /health and /tasks do not exist in
//         the rewrite. Their parity surfaces are tested instead:
//         GET /api/agents/[id]/messages → {messages:[{role:"user"|"agent",…}]}
//         and GET /api/audit → the audit trail (actor "agent", action "turn").
//   · T8  skills REPLACED: no /api/skills route exists; skills are on-disk
//         SKILL.md packs (tstack-style) read by the agent workflow — asserted
//         from disk — plus the consent-gate surface GET /api/approvals.
//
// Mock accounting semantics (see mock-provider.mjs header):
//   requests — processed provider calls only (injected 429s excluded);
//   byKey    — ALL attempts per 8-char key prefix (429s included) → exposes
//              failover; conversations — distinct first-user-text hashes among
//              PROCESSED requests (one coalesced... one conversation per turn).

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEV_TOOLS = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DEV_TOOLS, "..");
const MOCK_JS = path.join(DEV_TOOLS, "mock-provider.mjs");

const SENTINEL_PORT = Number(process.argv[2]) || 9100;
const MOCK_PORT = Number(process.env.E2E_MOCK_PORT) || 9911; // spec default 9911
const SENTINEL = `http://127.0.0.1:${SENTINEL_PORT}`;
const MOCK = `http://127.0.0.1:${MOCK_PORT}`;
const TMP = `/tmp/sentinel-e2e-${process.pid}`;
const EMAIL = "e2e@sentinel.test";
const PASSWORD = "e2e-super-password-9";
const CRON_SECRET = "e2e-cron-secret";

// ------------------------------------------------------------- helpers ---
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const json = (v) => JSON.stringify(v ?? null);
const clipNote = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

class Fail extends Error {}
const check = (cond, msg) => {
  if (!cond) throw new Fail(msg);
};
const eq = (actual, expected, msg) => check(actual === expected, `${msg} (expected ${json(expected)}, got ${json(actual)})`);

async function jfetch(url, { method = "GET", body, headers = {}, timeoutMs = 40000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      /* non-JSON body (e.g. Next 404 HTML) — keep text */
    }
    return { status: res.status, body: parsed, text, res };
  } finally {
    clearTimeout(timer);
  }
}

let COOKIE = ""; // sentinel_session value, captured from the real auth handshake
function cookieFrom(res) {
  const headers = res?.res?.headers;
  const jars = headers && typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [headers?.get("set-cookie")].filter(Boolean);
  for (const c of jars) {
    const m = /sentinel_session=([^;\s]+)/.exec(String(c));
    if (m) return m[1];
  }
  return null;
}
const api = (p, method = "GET", body) =>
  jfetch(`${SENTINEL}${p}`, { method, body, headers: COOKIE ? { cookie: `sentinel_session=${COOKIE}` } : {} });
const mock = (p) => jfetch(`${MOCK}${p}`);

// ------------------------------------------------------------ children ---
const children = [];
let shuttingDown = false;
const sentinelLog = []; // rolling capture of sentinel stdout+stderr (honest-failure evidence)
const errTails = {};

function startChild(name, command, args, extraEnv, cwd) {
  const child = spawn(command, args, { cwd, env: { ...baseEnv(), ...extraEnv }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  children.push(child);
  const pipe = (stream, isErr) => {
    let buf = "";
    stream.setEncoding("utf8");
    stream.on("data", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, "");
        buf = buf.slice(i + 1);
        if (!line) continue;
        if (name === "sentinel") {
          sentinelLog.push(line);
          if (sentinelLog.length > 500) sentinelLog.shift();
        }
        if (isErr) errTails[name] = `${errTails[name] || ""}${line}\n`.split("\n").slice(-15).join("\n");
        console.log(`  [${name}] ${line}`);
      }
    });
  };
  pipe(child.stdout, false);
  pipe(child.stderr, true);
  child.on("exit", (code, sig) => {
    if (!shuttingDown) console.log(`  [${name}] exited early code=${code} sig=${sig}`);
  });
  return child;
}

// minimal env — never inherit the host's DATABASE_URL / *_API_KEYS / tokens
function baseEnv() {
  const env = {};
  for (const k of ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "TERM"]) if (process.env[k]) env[k] = process.env[k];
  env.NO_UPDATE_NOTIFIER = "1";
  env.NEXT_TELEMETRY_DISABLED = "1";
  return env;
}

async function killTree(child) {
  const sig = (s) => {
    try {
      process.kill(-child.pid, s); // negative pid = the whole process group (npm → next)
    } catch {
      try {
        child.kill(s);
      } catch {
        /* already gone */
      }
    }
  };
  sig("SIGTERM");
  await sleep(900);
  if (child.exitCode === null) sig("SIGKILL");
}

async function cleanup() {
  shuttingDown = true;
  for (const c of children) await killTree(c);
  try {
    fs.rmSync(TMP, { recursive: true, force: true });
  } catch {
    /* nothing to clean */
  }
}

async function waitFor(label, probe, ok, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    for (const c of children) {
      if (c.exitCode !== null) throw new Fail(`child "${c === children[0] ? "mock" : "sentinel"}" exited early (code ${c.exitCode})\n[stderr tail]\n${errTails.mock || errTails.sentinel || "(none)"}`);
    }
    try {
      last = await probe();
      if (ok(last)) return last;
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }
  throw new Fail(`timeout waiting for ${label}${last ? ` (last HTTP ${last.status})` : ""}\n[stderr tail]\n${errTails.mock || errTails.sentinel || "(none)"}`);
}

// --------------------------------------------------------------- runner ---
const results = [];
async function runTest(id, label, fn) {
  try {
    const note = await fn();
    results.push({ id, label, pass: true, note: note || "" });
    console.log(`  [PASS] ${id} ${label}${note ? ` — ${clipNote(note, 100)}` : ""}`);
  } catch (e) {
    const msg = String(e.message || e).replace(/\s+/g, " ").trim();
    results.push({ id, label, pass: false, note: msg });
    console.log(`  [FAIL] ${id} ${label} — ${clipNote(msg, 170)}`);
  }
}

function agentIdNamed(name) {
  return async () => {
    const r = await api("/api/agents");
    const a = (r.body?.agents || []).find((x) => x.name === name);
    check(a, `agent "${name}" not found in /api/agents (got ${clipNote(json(r.body?.agents), 120)})`);
    return a.id;
  };
}
const primaryAgentId = agentIdNamed("Primary");

// ------------------------------------------------------------------- T1 ---
// Health is open; every other route demands the signed session cookie. The
// cookie comes from the REAL register/login handshake (no X-Sentinel-Secret in
// this rewrite — see header).
async function t1() {
  const h = await jfetch(`${SENTINEL}/api/health`);
  eq(h.status, 200, "GET /api/health (open) -> 200");
  eq(h.body?.status, "ok", "/api/health status == ok");
  eq(h.body?.service, "sentinel", "/api/health service == sentinel");
  eq(h.body?.persistent, true, "/api/health persistent == true (file DATABASE_URL reachable, migrations applied)");

  const noAuth = await api("/api/agents");
  eq(noAuth.status, 401, "GET /api/agents without a session -> 401");
  check(!COOKIE, "no session cookie is in play before the auth handshake");

  const reg = await jfetch(`${SENTINEL}/api/auth?mode=register`, { method: "POST", body: { email: EMAIL, password: PASSWORD } });
  eq(reg.status, 200, "POST /api/auth?mode=register -> 200");
  check(reg.body?.user?.id, `register returns a user (got ${clipNote(json(reg.body), 120)})`);
  COOKIE = cookieFrom(reg) || "";
  check(COOKIE, "register sets the sentinel_session cookie");

  const login = await jfetch(`${SENTINEL}/api/auth?mode=login`, { method: "POST", body: { email: EMAIL, password: PASSWORD } });
  eq(login.status, 200, "POST /api/auth?mode=login -> 200 (same credentials)");
  COOKIE = cookieFrom(login) || COOKIE;

  const withAuth = await api("/api/agents");
  eq(withAuth.status, 200, "GET /api/agents with session cookie -> 200");
  check(Array.isArray(withAuth.body?.agents), "agents list present");
  return "health open, anon 401, cookie session via real register+login";
}

// ------------------------------------------------------------------- T2 ---
async function t2() {
  const r = await api("/api/agents", "POST", { name: "research", job: "secondary scout for e2e" });
  eq(r.status, 201, "POST /api/agents -> 201");
  check(r.body?.agent?.id, `agent returned with an id (got ${clipNote(json(r.body), 120)})`);

  const list = await api("/api/agents");
  eq(list.status, 200, "GET /api/agents -> 200");
  const names = (list.body?.agents || []).map((a) => a.name);
  check(names.includes("research"), `"research" listed (got ${json(names)})`);
  check(names.includes("Primary"), `auto-created "Primary" agent listed (registerUser ensures it)`);
  return `agents: ${names.join(", ")}`;
}

// ------------------------------------------------------------------- T3 ---
// Chat honest failure + key-pool bookkeeping + recovery. The rewrite has no
// job queue / coalescing (chat is synchronous), so the task's job-polling
// assertions became: the armed-trap chat must fail HONESTLY while walking the
// whole key pool (byKey proves it), and after disarm + probe the same chat
// must succeed with reply MOCK_FINAL at exactly conversations===1,
// requests===2 (one tool round + one final — the task's preferred (a)).
async function t3() {
  const primary = await primaryAgentId();
  const baseUrl = `${MOCK}/v1`;

  const pr = await api("/api/providers", "POST", { name: "mock-openai", baseUrl, model: "mock-1" });
  eq(pr.status, 201, "POST /api/providers (create provider) -> 201");
  const providerId = pr.body?.provider?.id;
  check(providerId, `provider id returned (got ${clipNote(json(pr.body), 120)})`);

  const keyIds = [];
  for (const key of ["sk-key-one", "sk-key-two", "sk-key-three"]) {
    const kr = await api("/api/providers", "POST", { providerId, apiKey: key, keyLabel: key.replace("sk-", "") });
    eq(kr.status, 201, `POST /api/providers (attach ${key}) -> 201`);
    keyIds.push(kr.body?.key?.id);
  }
  check(keyIds.every(Boolean), "all three keys attached with ids");

  const s0 = (await mock("/stats")).body;
  eq(s0.requests, 0, "no provider calls happened while the trap was armed and idle");

  // 1. armed trap: the chat walks the pool, every key eats the injected 429,
  //    and the route fails honestly (handleRoute surfaces 500; the real reason
  //    — "all keys failed" — lands in the server log we capture).
  const failed = await api(`/api/agents/${encodeURIComponent(primary)}/chat`, "POST", { message: "hello mock — can you hear me?" });
  check(failed.status >= 400, `chat with every key 429ing must fail honestly (got HTTP ${failed.status}: ${clipNote(json(failed.body), 100)})`);
  await sleep(300);
  const logHit = sentinelLog.find((l) => /all keys failed/.test(l));
  check(logHit, `server log must contain the honest "all keys failed (429…)" reason — recent log: ${clipNote(sentinelLog.slice(-3).join(" | "), 140)}`);

  const stats = (await mock("/stats")).body;
  eq(stats.requests, 0, `injected 429s are NOT counted as processed requests (got ${stats.requests})`);
  const attempts = Object.values(stats.byKey || {}).reduce((a, b) => a + b, 0);
  check(attempts >= 3, `every pool key must have attempted (byKey sums to >= 3; got ${json(stats.byKey)})`);
  check(Object.keys(stats.byKey || {}).length >= 2, `byKey shows the failover walk (>= 2 distinct 8-char prefixes; got ${json(stats.byKey)}) — note: "sk-key-two"/"sk-key-three" share a prefix by design`);

  // 2. disarm + out-of-band probe recovery (the task's /disarm, Sentinel's real path)
  const d = await mock("/disarm");
  eq(d.body?.armed, false, "GET /disarm -> armed=false");
  for (const id of keyIds) {
    const p = await api(`/api/keys/${encodeURIComponent(id)}/probe`, "POST", {});
    eq(p.status, 200, `POST /api/keys/<id>/probe -> 200`);
    eq(p.body?.ok, true, `probe ${clipNote(id, 12)} ok against the disarmed mock (got ${clipNote(json(p.body), 90)})`);
  }
  const after = await api("/api/providers");
  const pool = (after.body?.providers || []).find((x) => x.id === providerId);
  check(pool, "provider still listed");
  eq(pool.keys.length, 3, "pool still has 3 keys");
  check(pool.keys.every((k) => k.status === "healthy"), `all keys healthy again after probe (got ${json(pool.keys.map((k) => k.status))})`);

  // 3. the working turn: one conversation, one tool round + one final
  const ok = await api(`/api/agents/${encodeURIComponent(primary)}/chat`, "POST", { message: "now answer with the mock final" });
  eq(ok.status, 200, `POST /api/agents/<id>/chat -> 200 (got ${ok.status}: ${clipNote(json(ok.body), 100)})`);
  check(String(ok.body?.reply ?? "").includes("MOCK_FINAL"), `reply carries MOCK_FINAL (got reply=${clipNote(json(ok.body?.reply), 80)})`);

  const stats2 = (await mock("/stats")).body;
  eq(stats2.conversations, 1, "the turn is ONE provider conversation (first-user-text hash)");
  eq(stats2.requests, 2, "exactly 2 processed requests: one tool round + one final");
  return `armed: honest failure, byKey=${json(stats.byKey)} (attempts ${attempts}); disarmed: probe recovers, chat 200 with MOCK_FINAL (requests=2, conversations=1)`;
}

// ------------------------------------------------------------------- T4 ---
// Vault: values are sealed at rest; listings and memory never carry plaintext.
async function t4() {
  const SECRET_VALUE = "supersecret123";
  const primary = await primaryAgentId();

  const r = await api("/api/vault", "POST", { label: "sec1", kind: "login", data: { username: "e2e-user", password: SECRET_VALUE } });
  eq(r.status, 201, "POST /api/vault -> 201");
  eq(r.body?.item?.label, "sec1", "stored item reports its label");
  check(r.body?.item?.id, `stored item has an id (got ${clipNote(json(r.body), 120)})`);
  check(!json(r.body).includes(SECRET_VALUE), "POST response never echoes the secret value");
  const itemId = r.body.item.id;

  const list = await api("/api/vault");
  eq(list.status, 200, "GET /api/vault -> 200");
  const listText = json(list.body);
  check(listText.includes("sec1"), `listing shows the label (got ${clipNote(listText, 140)})`);
  check(!listText.includes(SECRET_VALUE), `listing NEVER contains the secret value — got ${clipNote(listText, 160)}`);

  const mem = await api(`/api/agents/${encodeURIComponent(primary)}/memory`);
  eq(mem.status, 200, "GET /api/agents/<id>/memory -> 200");
  check(!json(mem.body).includes(SECRET_VALUE), "agent memory must NOT contain the secret value");

  const del = await api(`/api/vault?id=${encodeURIComponent(itemId)}`, "DELETE");
  eq(del.status, 200, "DELETE /api/vault?id= -> 200");
  eq(del.body?.ok, true, "DELETE returns {ok:true}");
  const after = await api("/api/vault");
  check(!json(after.body).includes("sec1"), "label gone after delete");
  return `label listed, value sealed (vault + memory clean), delete ok`;
}

// ------------------------------------------------------------------- T5 ---
// Files: the rewrite dispatches to a registered storage node OR Vercel Blob —
// there is no local-disk backend, so without either the write fails honestly.
async function t5() {
  const tgt = await api("/api/settings/files-target");
  eq(tgt.status, 200, "GET /api/settings/files-target -> 200");
  const kind = tgt.body?.fileTarget?.kind;
  check(kind === "blob" || kind === "node", `backend reported (got ${clipNote(json(tgt.body?.fileTarget), 100)})`);

  const b64 = Buffer.from("# hi", "utf8").toString("base64");
  const wr = await api("/api/files", "POST", { path: "notes/a.md", contentB64: b64 });
  if (wr.status === 201) {
    eq(wr.body?.written?.target, kind, "written response reports the backend");
    const listing = await api("/api/files?dir=/");
    eq(listing.status, 200, "GET /api/files -> 200");
    check(json(listing.body).includes("notes/a.md"), "listing contains notes/a.md");
    return `write succeeded to ${kind} target "${tgt.body.fileTarget.label}", listed`;
  }
  check(
    wr.status >= 400 && (wr.body?.error || wr.status === 500),
    `no storage backend (node/blob) configured → write must fail honestly (got HTTP ${wr.status}: ${clipNote(json(wr.body), 100)})`,
  );
  return `target reported (${kind}); write fails honestly without a node or BLOB_READ_WRITE_TOKEN — documented rewrite deviation (no local disk mode)`;
}

// ------------------------------------------------------------------- T6 ---
// Routines: natural-language schedules (min interval 5 minutes); the old
// 5-field cron is no longer parsed and must 400.
async function t6() {
  const primary = await primaryAgentId();

  const r = await api("/api/routines", "POST", { agentId: primary, name: "e2e-routine", schedule: "every 15 minutes", prompt: "ping the user briefly" });
  eq(r.status, 201, "POST /api/routines -> 201");
  const id = r.body?.routine?.id;
  check(id, `routine returned with an id (got ${clipNote(json(r.body), 140)})`);
  eq(r.body?.routine?.trigger?.everyMinutes, 15, `"every 15 minutes" parsed to everyMinutes=15`);

  const list = await api("/api/routines");
  eq(list.status, 200, "GET /api/routines -> 200");
  check((list.body?.routines || []).some((x) => x.id === id && x.name === "e2e-routine"), "GET lists the routine by id+name");

  const del = await api(`/api/routines/${encodeURIComponent(id)}`, "DELETE");
  eq(del.status, 200, "DELETE /api/routines/<id> -> 200");
  eq(del.body?.ok, true, "DELETE returns {ok:true} (the old {deleted:<id>} shape is gone)");
  const after = await api("/api/routines");
  check(!(after.body?.routines || []).some((x) => x.id === id), "routine gone after delete");

  const bad = await api("/api/routines", "POST", { agentId: primary, name: "cron-style", schedule: "*/15 * * * *", prompt: "nope" });
  eq(bad.status, 400, "POST with a 5-field cron schedule -> 400 (natural language only in this rewrite)");
  check(/parse/i.test(String(bad.body?.error || "")), `error explains the parse failure (got ${clipNote(json(bad.body), 100)})`);
  return `routine created/listed/deleted; cron schedule honestly rejected`;
}

// ------------------------------------------------------------------- T7 ---
// gork-compat REPLACED (see header): /v1/*, root /health and /tasks do not
// exist. Their parity surfaces that DO exist are tested here: the message
// history (the old /v1/conversations/<id>/messages) and the audit trail (the
// bookkeeping the old /tasks daemon surface fed).
async function t7() {
  const primary = await primaryAgentId();

  const msgs = await api(`/api/agents/${encodeURIComponent(primary)}/messages`);
  eq(msgs.status, 200, "GET /api/agents/<id>/messages -> 200");
  const list = msgs.body?.messages || [];
  check(list.length > 0, `message history non-empty (got ${list.length})`);
  eq(list[0].role, "user", "first message is the user's");
  check(
    list.some((m) => m.role === "agent" && String(m.content || "").includes("MOCK_FINAL")),
    `history carries the agent's MOCK_FINAL reply (roles seen: ${json([...new Set(list.map((m) => m.role))])})`,
  );

  const audit = await api("/api/audit");
  eq(audit.status, 200, "GET /api/audit -> 200");
  const events = audit.body?.events || [];
  check(
    events.some((e) => e.actor === "agent" && e.action === "turn"),
    `audit trail records agent turns (actions seen: ${json([...new Set(events.map((e) => e.action))].slice(0, 8))})`,
  );
  return `messages history + audit trail (parity for the retired /v1 + /tasks surface)`;
}

// ------------------------------------------------------------------- T8 ---
// skills REPLACED (see header): no /api/skills route exists — skills are
// on-disk SKILL.md packs the agent workflow reads. Assert the pack from disk,
// plus the consent-gate HTTP surface.
async function t8() {
  let packs = [];
  try {
    packs = fs.readdirSync(path.join(ROOT, "skills"), { withFileTypes: true })
      .filter((d) => d.isDirectory() && fs.existsSync(path.join(ROOT, "skills", d.name, "SKILL.md")))
      .map((d) => d.name);
  } catch {
    /* no skills dir — fail below */
  }
  check(packs.length >= 1, `skills pack present on disk with SKILL.md files (got ${json(packs)})`);
  check(packs.includes("sentinel-agent-review"), `house review skill present (got ${json(packs)})`);

  const appr = await api("/api/approvals");
  eq(appr.status, 200, "GET /api/approvals -> 200");
  check(Array.isArray(appr.body?.approvals), "approvals list present");
  check(Array.isArray(appr.body?.rules), "consent rules list present");
  return `skills on disk: ${packs.join(", ")}; approvals/rules gate reachable`;
}

// ----------------------------------------------------------------- main ---
async function main() {
  if (!fs.existsSync(MOCK_JS)) throw new Fail(`mock provider not found at ${MOCK_JS}`);
  if (!fs.existsSync(path.join(ROOT, "package.json"))) throw new Fail(`sentinel repo root not found at ${ROOT}`);
  fs.rmSync(TMP, { recursive: true, force: true }); // stale state from a previous run
  fs.mkdirSync(TMP, { recursive: true }); // libsql file: needs the directory to exist

  console.log(`sentinel e2e — sentinel :${SENTINEL_PORT} · mock :${MOCK_PORT} · state ${TMP}`);
  console.log("".padEnd(80, "-"));

  startChild("mock", process.execPath, [MOCK_JS, String(MOCK_PORT)], { MOCK_SCRIPT: "tools", MOCK_FAIL_WITH: "429" }, ROOT);
  await waitFor("mock /stats", () => mock("/stats"), (r) => r.status === 200, 10000);

  startChild(
    "sentinel",
    "npm",
    ["run", "start"],
    {
      PORT: String(SENTINEL_PORT),
      NODE_ENV: "production",
      DATABASE_URL: `file:${TMP}/s.db`,
      SESSION_SECRET: "e2e-session-secret",
      CRON_SECRET,
      SENTINEL_BROWSER_DEFAULT: "",
      MOCK_SCRIPT: "tools",
    },
    ROOT,
  );
  await waitFor(
    "GET /api/health",
    () => jfetch(`${SENTINEL}/api/health`),
    (r) => r.status === 200 && r.body?.status === "ok" && r.body?.service === "sentinel",
    30000,
  );

  console.log("sentinel healthy — mock trap armed (MOCK_FAIL_WITH=429) — running tests\n");
  await runTest("T1", "health open, anon 401, cookie auth via register+login", t1);
  await runTest("T2", "agents: create + list (with auto Primary)", t2);
  await runTest("T3", "chat honest failure on 429s + key failover + probe recovery + MOCK_FINAL turn", t3);
  await runTest("T4", "vault sealed, listed by label, never leaked, deletable", t4);
  await runTest("T5", "files target reported; honest failure without node/blob backend", t5);
  await runTest("T6", "routines CRUD + natural-language schedule, cron rejected", t6);
  await runTest("T7", "message history + audit trail (gork /v1+tasks parity)", t7);
  await runTest("T8", "skills pack on disk + approvals gate", t8);
}

try {
  await main();
} catch (e) {
  console.error(`\ne2e bootstrap failure: ${String(e.message || e)}`);
  await cleanup();
  process.exit(1);
}

await cleanup();

// ---- compact results table ----
console.log("\n  " + "=".repeat(78));
console.log(`  ${"TEST".padEnd(6)} ${"RESULT".padEnd(7)} ${"SCENARIO".padEnd(44)} NOTE`);
console.log("  " + "-".repeat(78));
for (const r of results) {
  console.log(`  ${r.id.padEnd(6)} ${(r.pass ? "PASS" : "FAIL").padEnd(7)} ${r.label.slice(0, 44).padEnd(44)} ${clipNote(r.note, 60)}`);
}
console.log("  " + "=".repeat(78));
const passed = results.filter((r) => r.pass).length;
console.log(`  SUMMARY: ${passed}/${results.length} passed${passed === results.length ? " — all green" : ` — ${results.length - passed} FAILED`}`);
console.log("  " + "=".repeat(78));

process.exit(passed === results.length && results.length ? 0 : 1);
