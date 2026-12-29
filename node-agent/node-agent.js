#!/usr/bin/env node
"use strict";
/*
 * node-agent — Sentinel's tiny on-device executor.
 *
 * Runs on hardware the USER owns (VPS, Termux phone, Arch desktop). The
 * Sentinel brain is serverless/read-only (Vercel), so anything durable or
 * stateful — files, shell, a local browser — happens HERE. Sentinel calls
 * this agent over HTTPS with a bearer secret and always expects JSON back.
 *
 *   POST /health     {}                        -> {ok, uptime, home}
 *   POST /fs/list    {path}                    -> {ok, entries:[{name,dir,size}]}
 *   POST /fs/read    {path, maxBytes}          -> {ok, content, b64, truncated}
 *   POST /fs/write   {path, b64}               -> {ok, bytes}
 *   POST /fs/delete  {path}                    -> {ok}
 *   POST /shell      {cmd, timeoutMs<=120000}  -> {ok, stdout, stderr, code}
 *   POST /browser/op {op, args}                -> local playwright if installed
 *
 * Node >= 18, CommonJS, zero npm dependencies.
 */

const http = require("node:http");
const crypto = require("node:crypto");
const fsp = require("node:fs/promises");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawn } = require("node:child_process");

// Load the sibling .env (written by install.sh). Real environment variables
// always win, so `PORT=9000 node node-agent.js` still overrides the file.
try {
  for (const line of fs.readFileSync(path.join(__dirname, ".env"), "utf8").split("\n")) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
} catch { /* no .env file — fine */ }

// ----------------------------------------------------------------- config --
const PORT = Number(process.env.PORT) || 8787;
const BIND = process.env.BIND || "127.0.0.1"; // SECURITY: loopback unless the user opts into BIND=0.0.0.0
const NODE_SECRET = String(process.env.NODE_SECRET || "");
const ALLOW_SHELL = process.env.ALLOW_SHELL === "1";

const MAX_BODY = 25 * 1024 * 1024; // request body cap (25 MB)
const READ_DEFAULT = 2_000_000; // /fs/read maxBytes default — never read more
const READ_CEILING = 25 * 1024 * 1024; // absolute read ceiling (memory safety)
const SHELL_TIMEOUT_DEFAULT = 30_000, SHELL_TIMEOUT_MAX = 120_000;
const SHELL_OUT_CAP = 1024 * 1024; // 1 MB stdout/stderr retention cap
// Best-effort blocklist — NOT a sandbox. Kept deliberately simple.
const SHELL_BLOCKLIST = ["rm -rf /", "mkfs", "dd if=", ":(){"];

const HOME_REQUESTED = process.env.SENTINEL_NODE_HOME || path.join(os.homedir(), "sentinel-node");
fs.mkdirSync(HOME_REQUESTED, { recursive: true });
// SECURITY: realpath the root so containment checks stay exact even when
// $HOME itself sits behind a symlink (common on macOS / some setups).
const ROOT = fs.realpathSync(HOME_REQUESTED);

// ---------------------------------------------------------------- helpers --
function send(res, code, payload) {
  res.statusCode = code;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.end(JSON.stringify(payload));
}
const fail = (res, code, error) => send(res, code, { ok: false, error });

function httpErr(message, statusCode) {
  return Object.assign(new Error(message), { statusCode, expose: true });
}

// SECURITY: timing-safe bearer check. The length comparison happens first only
// because timingSafeEqual throws on unequal lengths; it reveals nothing useful.
function authorized(req) {
  const m = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ""));
  if (!m || !NODE_SECRET) return false;
  const a = Buffer.from(m[1].trim(), "utf8");
  const b = Buffer.from(NODE_SECRET, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// SECURITY: map a contract path ("/", "/notes/x") to an absolute path inside
// ROOT. Leading slashes are stripped FIRST so "/etc/passwd" means
// ROOT/etc/passwd (never the OS root); `path.resolve` then neutralises ../,
// and we realpath the deepest EXISTING ancestor so a symlink pointing outside
// ROOT is rejected too.
async function safePath(input) {
  const rel = String(input ?? "/").replace(/^\/+/, ""); // "/x" and "x" both mean ROOT/x
  if (rel.includes("\0")) throw httpErr("bad path", 400);
  const abs = path.resolve(ROOT, rel || "."); // ../ segments may escape — verified below
  let probe = abs, real = null;
  for (let i = 0; i < 64 && real === null; i++) {
    try { real = await fsp.realpath(probe); } catch { probe = path.dirname(probe); }
  }
  // Fail closed: refuse unless the resolved path sits inside ROOT.
  const inside = real !== null && (real === ROOT || real.startsWith(ROOT + path.sep));
  if (!inside) throw httpErr("path outside node root", 400);
  return abs;
}

// Same text-vs-binary heuristic the Sentinel side (files.ts) uses, so the two
// ends never disagree about b64 encoding.
function looksTextual(buf) {
  const n = Math.min(buf.length, 2000);
  for (let i = 0; i < n; i++) {
    const b = buf[i];
    if (!(b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127) || b >= 160)) return false;
  }
  return true;
}

const FS_MSGS = {
  ENOENT: "not found", EACCES: "permission denied", EPERM: "permission denied",
  EISDIR: "path is a directory", ENOTDIR: "parent is not a directory",
  ENOSPC: "disk full", EMFILE: "too many open files", ENAMETOOLONG: "name too long",
};
function statusFor(err) {
  if (err && Number.isInteger(err.statusCode)) return err.statusCode;
  const code = err && err.code;
  if (code === "ENOENT") return 404;
  if (code === "EACCES" || code === "EPERM") return 403;
  if (code) return 400;
  return 500;
}
function friendly(err) {
  if (err && err.expose) return String(err.message);
  if (err && FS_MSGS[err.code]) return FS_MSGS[err.code];
  if (err && err.code) return `fs error ${err.code}`;
  return "internal error";
}

// -------------------------------------------------------------- fs routes --
async function hList(body) {
  const abs = await safePath(body.path);
  const st = await fsp.stat(abs);
  if (!st.isDirectory()) throw httpErr("not a directory", 400);
  const dirents = await fsp.readdir(abs, { withFileTypes: true });
  const entries = [];
  for (const d of dirents) {
    let size = 0;
    if (!d.isDirectory()) { try { size = (await fsp.stat(path.join(abs, d.name))).size; } catch { /* raced/unreadable -> 0 */ } }
    entries.push({ name: d.name, dir: d.isDirectory(), size });
  }
  entries.sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name)));
  return { ok: true, entries };
}

async function hRead(body) {
  const abs = await safePath(body.path);
  // SECURITY: never read more than maxBytes (default 2 MB, hard ceiling 25 MB).
  const maxBytes = Math.min(Math.max(Number(body.maxBytes) || READ_DEFAULT, 1), READ_CEILING);
  const fh = await fsp.open(abs, "r");
  try {
    const size = (await fh.stat()).size;
    const truncated = size > maxBytes;
    const buf = Buffer.alloc(Math.min(maxBytes, size));
    let read = 0;
    while (read < buf.length) {
      const { bytesRead } = await fh.read(buf, read, buf.length - read, read);
      if (bytesRead === 0) break;
      read += bytesRead;
    }
    const data = buf.subarray(0, read);
    const b64 = !looksTextual(data);
    return { ok: true, content: b64 ? data.toString("base64") : data.toString("utf8"), b64, truncated };
  } finally {
    await fh.close().catch(() => {});
  }
}

async function hWrite(body) {
  if (typeof body.path !== "string" || !body.path.trim()) throw httpErr("missing path", 400);
  if (typeof body.b64 !== "string") throw httpErr("missing b64 payload", 400);
  const abs = await safePath(body.path);
  const data = Buffer.from(body.b64, "base64");
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  await fsp.writeFile(abs, data);
  // SECURITY: post-write re-verification — if a just-created symlink component
  // moved the target outside ROOT, error out (cheap TOCTOU guard).
  const real = await fsp.realpath(abs).catch(() => "");
  if (real && !(real === ROOT || real.startsWith(ROOT + path.sep))) {
    throw httpErr("write landed outside node root", 400);
  }
  return { ok: true, bytes: data.length };
}

async function hDelete(body) {
  if (typeof body.path !== "string" || !body.path.trim()) throw httpErr("missing path", 400);
  const abs = await safePath(body.path);
  if (abs === ROOT) throw httpErr("refusing to delete the node root", 400);
  // Containment guaranteed by safePath; recursive covers directories too.
  await fsp.rm(abs, { recursive: true });
  return { ok: true };
}

// ------------------------------------------------------------ shell route --
function hShell(body) {
  // SECURITY: shell is opt-in only (ALLOW_SHELL=1); disabled by default.
  if (!ALLOW_SHELL) throw httpErr("shell disabled on this node (set ALLOW_SHELL=1)", 403);
  const cmd = String(body && body.cmd != null ? body.cmd : "");
  if (!cmd.trim()) throw httpErr("missing cmd", 400);
  // SECURITY: simple blocklist (whitespace-collapsed, lowercase, substring).
  const flat = cmd.replace(/\s+/g, " ").toLowerCase();
  for (const bad of SHELL_BLOCKLIST) {
    if (flat.includes(bad)) throw httpErr(`blocked command pattern: ${bad}`, 403);
  }
  // SECURITY: hard cap on timeout; SIGKILL enforces it.
  const timeoutMs = Math.min(Math.max(Number(body && body.timeoutMs) || SHELL_TIMEOUT_DEFAULT, 1), SHELL_TIMEOUT_MAX);
  return new Promise((resolve) => {
    let killed = false, spawnErr = null;
    const child = spawn("sh", ["-c", cmd], { cwd: ROOT, env: process.env });
    const out = [], errOut = [], outState = { n: 0 }, errState = { n: 0 };
    // SECURITY: retain at most 1 MB per stream; the rest is discarded.
    const collector = (sink, counter) => (chunk) => {
      if (counter.n >= SHELL_OUT_CAP) return;
      const room = SHELL_OUT_CAP - counter.n;
      const piece = chunk.length > room ? chunk.subarray(0, room) : chunk;
      sink.push(piece); counter.n += piece.length;
    };
    child.stdout.on("data", collector(out, outState));
    child.stderr.on("data", collector(errOut, errState));
    child.on("error", (e) => { spawnErr = e; });
    const timer = setTimeout(() => { killed = true; try { child.kill("SIGKILL"); } catch { /* gone */ } }, timeoutMs);
    child.on("close", () => {
      clearTimeout(timer);
      if (spawnErr) return resolve({ ok: false, error: `spawn failed: ${spawnErr.message}` });
      resolve({ // 124 = GNU timeout convention for "killed by timeout"
        ok: true,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(errOut).toString("utf8"),
        code: killed ? 124 : 0,
      });
    });
  });
}

// ----------------------------------------------------------- browser route --
async function hBrowser(body) {
  const op = String(body && body.op ? body.op : "");
  const args = (body && body.args) || {};
  let pw;
  try { pw = require("playwright"); } // optional local dependency, never bundled
  catch {
    return { ok: false, error: "no browser runtime on this node — install playwright + chromium or use a hosted browser provider" };
  }
  if (!["navigate", "click", "type", "screenshot", "extract"].includes(op)) {
    return { ok: false, error: "bad op — navigate|click|type|screenshot|extract" };
  }
  const url = args.url ? String(args.url) : null;
  let browser = null;
  try {
    // Fresh browser per op: stateless by design (each call is self-contained).
    browser = await pw.chromium.launch({ args: ["--no-sandbox"] }); // --no-sandbox for root/CI contexts
    const page = await (await browser.newContext()).newPage();
    if (!url) throw new Error("args.url is required — each /browser/op call runs in a fresh browser");
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
    switch (op) {
      case "navigate": return { ok: true, url: page.url(), title: await page.title() };
      case "click": await page.click(String(args.selector || "body"), { timeout: 15_000 }); return { ok: true };
      case "type": await page.fill(String(args.selector || "body"), String(args.text ?? "")); return { ok: true };
      case "screenshot": {
        const shot = await page.screenshot({ fullPage: Boolean(args.fullPage) });
        return { ok: true, b64: shot.toString("base64"), mime: "image/png" };
      }
      case "extract": return { ok: true, text: await page.evaluate(() => (document.body ? document.body.innerText : "")) };
      default: return { ok: false, error: "bad op" };
    }
  } catch (e) {
    return { ok: false, error: `browser op failed: ${String((e && e.message) || e).split("\n")[0]}` };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

// -------------------------------------------------------------- http glue --
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on("data", (c) => {
      n += c.length;
      // SECURITY: 25 MB body cap — kill oversized requests instead of buffering.
      if (n > MAX_BODY) { reject(httpErr("body too large (25MB cap)", 413)); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", () => reject(httpErr("request aborted", 400)));
  });
}

const ROUTES = {
  "/health": () => ({ ok: true, uptime: Math.floor(process.uptime()), home: ROOT, node: process.version, allow_shell: ALLOW_SHELL }),
  "/fs/list": hList,
  "/fs/read": hRead,
  "/fs/write": hWrite,
  "/fs/delete": hDelete,
  "/shell": hShell,
  "/browser/op": hBrowser,
};

const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  try {
    if (req.method === "GET" && pathname === "/") {
      return send(res, 200, { ok: true, service: "sentinel-node-agent", endpoints: Object.keys(ROUTES) });
    }
    const handler = ROUTES[pathname];
    if (!handler) return fail(res, 404, "not found");
    if (req.method !== "POST") return fail(res, 405, "POST only");
    // SECURITY GATE: every API route requires the bearer secret (timing-safe).
    if (!authorized(req)) return fail(res, 401, "bad or missing bearer token");
    const raw = await readBody(req);
    let body = {};
    if (raw.length) {
      try { body = JSON.parse(raw.toString("utf8") || "{}"); } catch { return fail(res, 400, "invalid JSON body"); }
      if (body === null || typeof body !== "object") body = {};
    }
    const result = await handler(body);
    return send(res, 200, result);
  } catch (err) {
    return fail(res, statusFor(err), friendly(err));
  }
});

// Fail closed at startup: an agent without a secret would 401 everything anyway.
if (!NODE_SECRET) {
  console.error("[node-agent] refusing to start: NODE_SECRET is not set.");
  console.error("[node-agent] run install.sh, or:  NODE_SECRET=$(openssl rand -hex 24) node node-agent.js");
  process.exit(1);
}

server.listen(PORT, BIND, () => {
  // Never log the secret itself — only a truncated fingerprint to verify config.
  const fp = crypto.createHash("sha256").update(NODE_SECRET).digest("hex").slice(0, 8);
  console.log(`[node-agent] listening on http://${BIND}:${PORT} (secret fingerprint sha256:${fp}…)`);
  console.log(`[node-agent] fs root: ${ROOT}`);
  console.log(`[node-agent] shell: ${ALLOW_SHELL ? "ENABLED (ALLOW_SHELL=1)" : "disabled (set ALLOW_SHELL=1 to enable)"}`);
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  });
}
