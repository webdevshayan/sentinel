// Sentinel API — one catch-all router (the gork pattern that survives Vercel).
// Every endpoint below the auth gate answers honestly and never leaks secrets.

import { NextRequest, NextResponse } from "next/server";
import { checkAuth } from "@/lib/auth";
import { ensureSchema, q, q1, run, dbMode } from "@/db";
import { sealText, uid } from "@/lib/seal";
import { addKey, listKeys, providerStatus } from "@/lib/providers/llm";
import { addBrowserKey, browserStatus } from "@/lib/browser/keys";
import { record, recall, remember, setGoal, memorySummary, readAllEvents } from "@/lib/memory";
import {
  enqueueJob, processQueuedJobs, enqueueSpawn,
  runDueRoutines, processSpawns, tick,
} from "@/lib/agent";
import { listSkills } from "@/lib/skills";
import { putFile, getFile, listFiles, activeBackend } from "@/lib/storage";

const VERSION = "0.1.0";

const UUID_OK = /^[\w.-]{1,80}$/;

type HandleResult = { status: number; body: any; cookie?: string };

async function handle(req: NextRequest, parts: string[]): Promise<HandleResult> {
  await ensureSchema().catch(() => {});
  const method = req.method.toUpperCase();
  const p = ("/api/" + parts.join("/")).replace(/\/+$/, "") || "/api";
  const url = new URL(req.url);
  const needBody = ["POST", "PUT", "PATCH"].includes(method);
  let body: any = {};
  if (needBody) {
    try {
      body = await req.json();
    } catch {
      body = {};
    }
  }

  switch (true) {
    case p === "/api/login" && method === "POST": {
      const password = String(body?.password ?? "");
      if (!process.env.SENTINEL_SECRET) return { status: 200, body: { ok: true, open: true } };
      if (password && password === process.env.SENTINEL_SECRET) {
        const res = { status: 200, body: { ok: true } };
        return { ...res, cookie: `sentinel_secret=${encodeURIComponent(password)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000` };
      }
      return { status: 401, body: { error: "wrong password" } };
    }

    case p === "/api/health":
      return {
        status: 200,
        body: {
          status: "ok", service: "sentinel", version: VERSION, time: new Date().toISOString(),
          db: dbMode(), filesBackend: activeBackend(), providers: providerStatus().providers.map((x) => ({ provider: x.provider, keys: x.keys })),
          browser: browserStatus(),
        },
      };

    case p === "/api/presence": {
      const agents = await q<any>(`SELECT * FROM agents ORDER BY created_at`);
      const jobs = await q<{ status: string }>(`SELECT status FROM jobs`);
      const mem = await memorySummary(agents[0]?.id || "main");
      return {
        status: 200,
        body: {
          awake: true,
          standby: process.env.SENTINEL_STANDBY === "1",
          db: dbMode(), filesBackend: activeBackend(),
          agents: agents.map((a) => ({ id: a.id, name: a.name, role: a.role })),
          jobs: { queued: jobs.filter((j) => j.status === "queued").length, running: jobs.filter((j) => j.status === "running").length },
          memory: mem,
          providers: providerStatus(),
          browser: browserStatus(),
          skills: listSkills().length,
          time: new Date().toISOString(),
        },
      };
    }

    case p === "/api/agents" && method === "GET":
      return { status: 200, body: { agents: await q(`SELECT id, name, role, created_at FROM agents ORDER BY created_at`) } };
    case p === "/api/agents" && method === "POST": {
      const name = String(body?.name || "").trim();
      if (!name) return { status: 400, body: { error: "name is required" } };
      const id = uid("agent-");
      await run(`INSERT INTO agents (id, name, role, system_prompt, created_at) VALUES (?,?,?,?,?)`, [
        id, name, String(body?.role || ""), String(body?.system_prompt || ""), Date.now(),
      ]);
      return { status: 201, body: { agent: { id, name, role: body?.role || "" } } };
    }

    case p === "/api/chat" && method === "POST": {
      const conv = String(body?.conversation_id || "").trim();
      const text = String(body?.text ?? "").trim();
      const agentId = String(body?.agent_id || (await q1<any>(`SELECT id FROM agents ORDER BY created_at LIMIT 1`))?.id || "main");
      if (!conv || !text) return { status: 400, body: { error: "conversation_id and text are required" } };
      const id = await enqueueJob(agentId, conv, text);
      return { status: 201, body: { id, status: "queued", agent_id: agentId } };
    }

    case p === "/api/spawn" && method === "POST": {
      const task = String(body?.task ?? "").trim();
      if (!task) return { status: 400, body: { error: "task is required" } };
      const agentId = String(body?.agent_id || "main");
      const msg = await enqueueSpawn(agentId, task);
      return { status: 200, body: { message: msg } };
    }

    case p === "/api/routines" && method === "GET":
      return { status: 200, body: { routines: await q(`SELECT id, agent_id, title, prompt, schedule, enabled, last_run FROM routines ORDER BY created_at DESC`) } };
    case p === "/api/routines" && method === "POST": {
      const title = String(body?.title || "").trim();
      const prompt = String(body?.prompt || "").trim();
      if (!title || !prompt) return { status: 400, body: { error: "title and prompt are required" } };
      const schedule = String(body?.schedule || "*/15 * * * *");
      if (schedule.split(/\s+/).length !== 5) return { status: 400, body: { error: "schedule must be a 5-field cron (min interval 5 minutes enforced at run time)" } };
      const id = uid("rt-");
      await run(`INSERT INTO routines (id, agent_id, title, prompt, schedule, enabled, created_at) VALUES (?,?,?,?,?,1,?)`, [
        id, String(body?.agent_id || "main"), title, prompt, schedule, Date.now(),
      ]);
      return { status: 201, body: { routine: { id, title, schedule } } };
    }

    case p === "/api/vault" && method === "POST": {
      const label = String(body?.label ?? "").trim();
      const value = String(body?.value ?? "");
      if (!/^[\w.-]{1,64}$/.test(label)) return { status: 400, body: { error: "label must match [A-Za-z0-9._-]{1,64}" } };
      if (!value.trim()) return { status: 400, body: { error: "value is required" } };
      const ttl = Math.min(Math.max(Number(body?.ttlSeconds ?? body?.ttl) || 300, 10), 86400);
      const sealed = sealText(value);
      const expiresAt = Date.now() + ttl * 1000;
      await run(`INSERT INTO vault (label, s, iv, tag, expires_at, one_time, created_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(label) DO UPDATE SET s=excluded.s, iv=excluded.iv, tag=excluded.tag, expires_at=excluded.expires_at, one_time=excluded.one_time`, [
        label, sealed.s, sealed.iv, sealed.tag, expiresAt, body?.oneTime === false ? 0 : 1, Date.now(),
      ]);
      await record("main", { kind: "handoff", actor: "user", text: `secret "${label}" handed to the agent — sealed, expires in ${ttl}s. I cannot read it, only use it.`, tags: ["handoff"] });
      return { status: 200, body: { stored: true, label, expiresAt } };
    }
    case p === "/api/vault" && method === "GET": {
      const rows = await q<any>(`SELECT label, expires_at, one_time FROM vault`);
      const now = Date.now();
      const entries = rows.filter((r) => r.expires_at > now);
      return { status: 200, body: { entries, count: entries.length } };
    }

    case p === "/api/files" && method === "GET":
      return { status: 200, body: { backend: activeBackend(), files: await listFiles(String(url.searchParams.get("agent") || "main")) } };
    case p === "/api/files" && method === "POST": {
      const path = String(body?.path || "").trim();
      const content = String(body?.content || "");
      if (!path || !content) return { status: 400, body: { error: "path and content (base64 or text) are required" } };
      const data = body?.encoding === "base64" ? Buffer.from(content, "base64") : Buffer.from(content, "utf8");
      const r = await putFile(String(body?.agent_id || "main"), path, data, String(body?.mime || "text/plain"));
      return { status: 200, body: r };
    }

    case p === "/api/keys" && method === "GET":
      return { status: 200, body: { llm: await listKeys(), env: providerStatus().providers, browser: browserStatus() } };
    case p === "/api/keys" && method === "POST": {
      const type = String(body?.type || "llm");
      const provider = String(body?.provider || "").trim();
      const key = String(body?.key || "").trim();
      if (!provider || !key) return { status: 400, body: { error: "provider and key are required" } };
      if (type === "browser") return { status: 200, body: await addBrowserKey(provider, key) };
      return { status: 200, body: await addKey(provider, key) };
    }

    case p === "/api/browser/state":
      return { status: 200, body: { providers: browserStatus(), default: process.env.SENTINEL_BROWSER_DEFAULT || "auto" } };
    case p === "/api/browser/control" && method === "POST": {
      const action = String(body?.action ?? body?.command ?? "").toLowerCase();
      if (!["pause", "resume", "stop", "takeover"].includes(action)) return { status: 400, body: { error: "action must be pause|resume|stop|takeover" } };
      const mode = action === "resume" || action === "stop" ? "free" : action;
      await run(`INSERT INTO settings (key, value, t) VALUES ('browserControl', ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, t=excluded.t`, [mode, Date.now()]);
      return { status: 200, body: { control: { mode } } };
    }

    case p === "/api/memory" && method === "GET": {
      const agentId = String(url.searchParams.get("agent") || "main");
      const query = url.searchParams.get("q");
      const results = query ? await recall(agentId, query, Math.min(Number(url.searchParams.get("k")) || 12, 40)) : await readAllEvents(agentId, 20);
      return { status: 200, body: { summary: await memorySummary(agentId), results: results.map((e) => ({ t: e.t, kind: e.kind, text: e.text })) } };
    }
    case p === "/api/memory" && method === "POST": {
      const agentId = String(body?.agent_id || "main");
      if (body?.fact) await remember(agentId, String(body.fact), body?.importance === "high" ? "high" : "normal");
      if (body?.goal) await setGoal(agentId, String(body.goal), body?.status === "done" ? "done" : "open");
      if (!body?.fact && !body?.goal) return { status: 400, body: { error: "fact or goal is required" } };
      return { status: 200, body: { ok: true } };
    }

    case p === "/api/skills" && method === "GET":
      return { status: 200, body: { skills: listSkills() } };

    case p === "/api/standby" && method === "POST": {
      const on = Boolean(body?.on);
      await run(`INSERT INTO settings (key, value, t) VALUES ('standby', ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, t=excluded.t`, [on ? "1" : "0", Date.now()]);
      process.env.SENTINEL_STANDBY = on ? "1" : "0";
      return { status: 200, body: { standby: on } };
    }

    case p === "/api/tick": {
      process.env.SENTINEL_STANDBY = (await q1<any>(`SELECT value FROM settings WHERE key='standby'`))?.value || "0";
      const jobs = await processQueuedJobs();
      const spawns = await processSpawns();
      const routines = await runDueRoutines();
      const agents = await q<{ id: string }>(`SELECT id FROM agents`);
      const reviews = [];
      for (const a of agents) reviews.push(await (await import("@/lib/agent")).proactiveReview(a.id));
      return { status: 200, body: { jobs, spawns, routines, reviews } };
    }

    // browser ops direct (computer use from the UI or scripts)
    case p === "/api/browser/op" && method === "POST": {
      const { createSession } = await import("@/lib/browser/session");
      const { runOp, releaseSession } = await import("@/lib/browser/computer");
      const session = await createSession(String(body?.provider || process.env.SENTINEL_BROWSER_DEFAULT || ""));
      try {
        const ops: any[] = Array.isArray(body?.ops) ? body.ops : [body];
        const results = [];
        for (const op of ops) results.push(await runOp(session, op));
        return { status: 200, body: { provider: session.provider, results } };
      } finally {
        if (!body?.keepAlive) await releaseSession(session);
      }
    }

    default:
      return { status: 404, body: { error: `not found: ${method} ${p}` } };
  }
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  if (!checkAuth(req, "/api/" + path.join("/"))) return NextResponse.json({ error: "bad or missing X-Sentinel-Secret" }, { status: 401 });
  let out;
  try {
    out = await handle(req, path);
  } catch (e: any) {
    return NextResponse.json({ error: String(e.message || e), hint: e.message?.includes("no database") ? "set TURSO_DATABASE_URL + TURSO_AUTH_TOKEN" : undefined }, { status: 500 });
  }
  const res = NextResponse.json(out.body, { status: out.status });
  if ((out as any).cookie) res.headers.append("set-cookie", (out as any).cookie);
  return res;
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  if (!checkAuth(req, "/api/" + path.join("/"))) return NextResponse.json({ error: "bad or missing X-Sentinel-Secret" }, { status: 401 });
  let out;
  try {
    out = await handle(req, path);
  } catch (e: any) {
    return NextResponse.json({ error: String(e.message || e), hint: e.message?.includes("no database") ? "set TURSO_DATABASE_URL + TURSO_AUTH_TOKEN" : undefined }, { status: 500 });
  }
  const res = NextResponse.json(out.body, { status: out.status });
  if ((out as any).cookie) res.headers.append("set-cookie", (out as any).cookie);
  return res;
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  if (!checkAuth(req, "/api/" + path.join("/"))) return NextResponse.json({ error: "bad or missing X-Sentinel-Secret" }, { status: 401 });
  let out;
  try {
    out = await handle(req, path);
  } catch (e: any) {
    return NextResponse.json({ error: String(e.message || e), hint: e.message?.includes("no database") ? "set TURSO_DATABASE_URL + TURSO_AUTH_TOKEN" : undefined }, { status: 500 });
  }
  return NextResponse.json(out.body, { status: out.status });
}

export const maxDuration = 60;
export const dynamic = "force-dynamic";
