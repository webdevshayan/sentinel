// Sentinel agent — the living layer. One tool loop shared by chat jobs,
// routines, and self-invocations. The subconscious (journal + facts + goals +
// recency + retrieval) is injected into EVERY call, and everything the agent
// says/does is journalled first. Messages arriving mid-generation are folded
// in between rounds; bursts coalesce into one turn.

import { chat, type ChatMessage } from "@/lib/providers/llm";
import { record, recall, remember, setGoal, coreContext } from "@/lib/memory";
import { run as dbRun, q, q1 } from "@/db";
import { listSkills, readSkill } from "@/lib/skills";
import { createSession, type Session } from "@/lib/browser/session";
import { runOp, releaseSession } from "@/lib/browser/computer";
import { putFile, getFile, listFiles, activeBackend } from "@/lib/storage";
import { uid } from "@/lib/seal";

const MAX_ROUNDS = 6;
const CLIP = 8000;
const clip = (s: string) => String(s ?? "").slice(0, CLIP) || "ok";
export const COALESCED_ACK = "☝️ got all of it — answering below";

// ------------------------------------------------------------------ tools ---
const TOOLS = [
  { type: "function", function: { name: "remember", description: "Save a lasting fact about the user or yourself into core memory.", parameters: { type: "object", properties: { fact: { type: "string" }, importance: { type: "string", enum: ["normal", "high"] } }, required: ["fact"] } } },
  { type: "function", function: { name: "recall", description: "Search your lifetime memory journal.", parameters: { type: "object", properties: { query: { type: "string" }, k: { type: "integer" } }, required: ["query"] } } },
  { type: "function", function: { name: "set_goal", description: "Set or close one of your own goals.", parameters: { type: "object", properties: { text: { type: "string" }, status: { type: "string", enum: ["open", "done"] } }, required: ["text"] } } },
  { type: "function", function: { name: "spawn_self", description: "Queue a task for your future self, who wakes with full context and does it.", parameters: { type: "object", properties: { task: { type: "string" } }, required: ["task"] } } },
  { type: "function", function: { name: "browse", description: "Fetch a web page and return its visible text (fast skim, no browser session).", parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] } } },
  { type: "function", function: { name: "computer", description: "Drive a real browser: navigate, click (selector or x,y), type, press, read, scroll, screenshot, wait, eval. Use for sign-ins, forms, and anything needing a real browser.", parameters: { type: "object", properties: { action: { type: "string" } }, additionalProperties: true, required: ["action"] } } },
  { type: "function", function: { name: "save_file", description: "Save a file to the user's chosen storage (cloud, their own box, or disk).", parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" }, mime: { type: "string" } }, required: ["path", "content"] } } },
  { type: "function", function: { name: "read_file", description: "Read a stored file as text.", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } } },
  { type: "function", function: { name: "list_files", description: "List the agent's stored files.", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "notify", description: "Push a short message to the user via ntfy.", parameters: { type: "object", properties: { title: { type: "string" }, text: { type: "string" } }, required: ["text"] } } },
  { type: "function", function: { name: "list_skills", description: "List installed skills (workflows you can learn and follow).", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "read_skill", description: "Read a skill's full instructions.", parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } } },
];

async function browseText(url: string): Promise<string> {
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { "user-agent": "Mozilla/5.0 Sentinel/0.1", accept: "text/html,text/plain;q=0.9,*/*;q=0.5" } });
    const html = await res.text();
    return clip(
      html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim()
    );
  } catch (e: any) {
    return `error: ${String(e.message || e)}`;
  } finally {
    clearTimeout(timer);
  }
}

async function notifyNtfy(title: string, text: string) {
  const topic = process.env.NTFY_TOPIC;
  if (!topic) return { pushed: false, reason: "no NTFY_TOPIC" };
  try {
    const res = await fetch(`https://ntfy.sh/${topic}`, { method: "POST", headers: { title }, body: String(text).slice(0, 4000) });
    return { pushed: res.ok };
  } catch (e: any) {
    return { pushed: false, reason: String(e.message || e) };
  }
}

async function runTool(agentId: string, name: string, args: any, ctx: { session?: Session }): Promise<string> {
  switch (name) {
    case "remember":
      return (await remember(agentId, args.fact, args.importance === "high" ? "high" : "normal")) ? `remembered: ${args.fact}` : "nothing to remember";
    case "recall": {
      const found = await recall(agentId, args.query, Math.min(Number(args.k) || 8, 30));
      return found.length ? found.map((e) => `[${e.t}] ${e.kind}: ${String(e.text).slice(0, 300)}`).join("\n") : "nothing found";
    }
    case "set_goal":
      await setGoal(agentId, args.text, args.status === "done" ? "done" : "open");
      return `goal ${args.status === "done" ? "closed" : "set"}: ${args.text}`;
    case "spawn_self":
      return await enqueueSpawn(agentId, args.task);
    case "browse":
      return await browseText(args.url || "");
    case "computer": {
      if (!ctx.session) ctx.session = await createSession(process.env.SENTINEL_BROWSER_DEFAULT);
      const r = await runOp(ctx.session, args);
      return JSON.stringify(r).slice(0, CLIP);
    }
    case "save_file": {
      const data = Buffer.from(String(args.content ?? ""), "utf8");
      const r = await putFile(agentId, args.path, data, args.mime || "text/plain");
      return `saved to ${r.backend}: ${r.path} (${r.size} bytes)`;
    }
    case "read_file": {
      const buf = await getFile(agentId, args.path);
      return buf ? clip(buf.toString("utf8")) : "not found";
    }
    case "list_files": {
      const rows = await listFiles(agentId, 30);
      return rows.length ? rows.map((r: any) => `${r.backend}:${r.path} (${r.size}b)`).join("\n") : `no files yet (backend: ${activeBackend()})`;
    }
    case "notify": {
      const r = await notifyNtfy(args.title || "Sentinel", args.text || "");
      return r.pushed ? "pushed" : `not pushed (${r.reason})`;
    }
    case "list_skills": {
      const s = listSkills();
      return s.length ? s.map((x) => `${x.id}: ${x.title} — ${x.summary}`).join("\n") : "no skills installed";
    }
    case "read_skill":
      return (await Promise.resolve(readSkill(args.id))) ?? `no skill "${args.id}"`;
    default:
      return `error: unknown tool "${name}"`;
  }
}

// --------------------------------------------------------- self-invocation ---
export async function enqueueSpawn(agentId: string, task: string): Promise<string> {
  const pending = await q1<{ n: number }>(`SELECT COUNT(*) as n FROM jobs WHERE agent_id=? AND conversation_id='__self__' AND status='queued'`, [agentId]);
  if ((pending?.n ?? 0) >= 3) return "error: spawn queue is full (3 pending)";
  const id = uid("job-");
  await dbRun(`INSERT INTO jobs (id, agent_id, conversation_id, text, status, created_at) VALUES (?,?,?,?,?,?)`, [
    id, agentId, "__self__", String(task).slice(0, 2000), "queued", Date.now(),
  ]);
  await record(agentId, { kind: "spawn", actor: "self", text: `queued: ${task}`, tags: ["self"] });
  return `self-invocation queued (${id}) — I will wake up and do it with full context`;
}

// ------------------------------------------------------------ the turn -------
export async function runAgentTurn(opts: { agentId: string; text: string; mode?: string; source?: string; skipUserJournal?: boolean; conversationId?: string; jobId?: string }) {
  const { agentId, mode = "chat", source = "api", skipUserJournal = false, conversationId = null, jobId = null } = opts;
  const turnStart = Date.now();
  const ctx: { session?: Session } = {};

  if (!skipUserJournal) await record(agentId, { kind: mode === "chat" ? "chat_user" : mode, actor: "user", text: opts.text, tags: [source] });

  const absorb = async (): Promise<string[]> => {
    if (!conversationId) return [];
    const got: string[] = [];
    for (const other of await q<{ id: string; text: string }>(
      `SELECT id, text FROM jobs WHERE conversation_id=? AND status='queued' AND id<>? AND created_at>=? ORDER BY created_at LIMIT 10`,
      [conversationId, jobId ?? "", turnStart]
    )) {
      await dbRun(`UPDATE jobs SET status='done', absorbed_by=?, reply=? WHERE id=?`, [jobId ?? "in-flight", COALESCED_ACK, other.id]);
      got.push(other.text);
    }
    return got;
  };

  const mem = await coreContext(agentId, 10);
  const hits = await recall(agentId, opts.text, 8);
  const subconscious = [
    "=== YOUR SUBCONSCIOUS (lifetime memory, in every thought) ===",
    `Core facts: ${mem.coreFacts.length ? mem.coreFacts.map((f) => `- ${f}`).join("\n") : "- (none yet — build them)"}`,
    `Open goals: ${mem.goals.length ? mem.goals.map((g) => `- ${g}`).join("\n") : "- (none)"}`,
    `Last ${mem.recent.length} lived moments:\n${mem.recent.map((l) => `  ${l}`).join("\n")}`,
    hits.length ? `Relevant older memories:\n${hits.map((h) => `  [${h.t}] ${h.kind}: ${String(h.text).slice(0, 200)}`).join("\n")}` : "",
    `(${mem.totalEvents} events total — you never forget any)`,
  ].filter(Boolean).join("\n");

  const persona =
    mode === "task"
      ? `You are Sentinel, running a scheduled routine. Be brief. ${subconscious}`
      : mode === "spawn"
        ? `You are Sentinel — one continuous person living on the user's own hardware, warm and direct, never corporate. You just woke yourself up to do something you decided earlier. ${subconscious}\n\nThe task you gave yourself:\n${opts.text}`
        : `You are Sentinel — one continuous person, not a chat session. You live on the user's own hardware with a real browser, real files, and a lifetime memory. Warm, direct, occasionally playful, never corporate, never 'As an AI…'. Reference past events naturally. Proactive: notice what needs doing, do it or say it, spawn yourself for follow-ups. Concise like a person texting. ${subconscious}`;

  const messages: ChatMessage[] = [{ role: "system", content: persona }, { role: "user", content: opts.text }];
  const toolLog: { name: string; result: string }[] = [];
  let reply = "";
  let rounds = 0;

  try {
    for (; rounds < MAX_ROUNDS; rounds++) {
      for (const t of await absorb()) {
        messages.push({ role: "user", content: `[they sent this while you were typing] ${t}` });
        await record(agentId, { kind: "interjection", actor: "user", text: t, tags: [source, "mid-turn"] });
      }
      const assistant = await chat(null, messages, TOOLS);
      messages.push(assistant);
      const calls = assistant.tool_calls || [];
      if (!calls.length) {
        const late = await absorb();
        if (late.length) {
          for (const t of late) {
            messages.push({ role: "user", content: `[they sent this while you were typing — fold it into your reply] ${t}` });
            await record(agentId, { kind: "interjection", actor: "user", text: t, tags: [source, "mid-generation"] });
          }
          continue;
        }
        reply = assistant.content ?? "";
        break;
      }
      for (const call of calls) {
        const name = call.function?.name || "";
        let args: any = {};
        try { args = JSON.parse(call.function?.arguments || "{}"); } catch {}
        let result: string;
        try {
          result = clip(await runTool(agentId, name, args, ctx));
        } catch (e: any) {
          result = `error: ${String(e.message || e).slice(0, 300)}`;
        }
        toolLog.push({ name, result: String(result).slice(0, 160) });
        await record(agentId, { kind: "tool", actor: "self", text: `${name}(${JSON.stringify(args).slice(0, 240)}) -> ${String(result).slice(0, 200)}`, tags: [source] });
        messages.push({ role: "tool", tool_call_id: call.id, content: clip(result) });
      }
    }
    if (rounds >= MAX_ROUNDS && !reply) {
      messages.push({ role: "user", content: "(Stop using tools now — summarize what you found and answer.)" });
      reply = (await chat(null, messages))?.content ?? "";
    }
  } finally {
    if (ctx.session) await releaseSession(ctx.session);
  }

  await record(agentId, { kind: "chat_ai", actor: "self", text: reply, tags: [source] });
  return { reply, toolLog, memoryHits: hits.length };
}

// ------------------------------------------------------- chat jobs (SQL) -----
export async function enqueueJob(agentId: string, conversationId: string, text: string): Promise<string> {
  const id = uid("job-");
  await dbRun(`INSERT INTO jobs (id, agent_id, conversation_id, text, status, created_at) VALUES (?,?,?,?,?,?)`, [
    id, agentId, conversationId, text, "queued", Date.now(),
  ]);
  await record(agentId, { kind: "chat_user", actor: "user", text, tags: ["phone", `conv:${conversationId}`], });
  return id;
}

const COALESCE_MS = () => Math.min(Math.max(Number(process.env.SENTINEL_COALESCE_MS) || 1200, 0), 3000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function processOneJob(job: { id: string; agent_id: string; conversation_id: string; text: string }): Promise<{ id: string; status: string }> {
  try {
    const others = await q<{ id: string; text: string; created_at: number }>(
      `SELECT id, text, created_at FROM jobs WHERE conversation_id=? AND status='queued' AND id<>? ORDER BY created_at LIMIT 10`,
      [job.conversation_id, job.id]
    );
    const transcript = [{ created_at: 0, text: job.text, self: true }, ...others.map((o) => ({ created_at: o.created_at, text: o.text, self: false }))]
      .sort((a, b) => a.created_at - b.created_at);
    for (const o of others) await dbRun(`UPDATE jobs SET status='done', absorbed_by=?, reply=? WHERE id=?`, [job.id, COALESCED_ACK, o.id]);
    const text = transcript.length > 1 ? transcript.map((p) => (p.self ? p.text : `[they also sent this while you were typing]\n${p.text}`)).join("\n\n") : job.text;
    const turn = await runAgentTurn({ agentId: job.agent_id, text, mode: "chat", source: `conv:${job.conversation_id}`, skipUserJournal: true, conversationId: job.conversation_id, jobId: job.id });
    await dbRun(`UPDATE jobs SET status='done', reply=?, finished_at=? WHERE id=?`, [turn.reply, Date.now(), job.id]);
    const cfgTopic = process.env.NTFY_TOPIC;
    if (cfgTopic) await notifyNtfy("Sentinel — response ready", String(turn.reply).split("\n").filter((l) => l.trim()).slice(0, 3).join("\n").slice(0, 220) || "…");
    return { id: job.id, status: "done" };
  } catch (e: any) {
    await dbRun(`UPDATE jobs SET status='error', reply=?, finished_at=? WHERE id=?`, [`Task failed: ${String(e.message || e).slice(0, 300)}`, Date.now(), job.id]);
    return { id: job.id, status: "error" };
  }
}

export async function processQueuedJobs(agentId?: string, maxN = 3) {
  const results: { id: string; status: string }[] = [];
  const running = await q<{ conversation_id: string }>(`SELECT DISTINCT conversation_id FROM jobs WHERE status='running'`);
  const runningConvs = new Set(running.map((r) => r.conversation_id));
  const queued = await q<{ id: string; agent_id: string; conversation_id: string; text: string }>(
    `SELECT id, agent_id, conversation_id, text FROM jobs WHERE status='queued' ${agentId ? "AND agent_id=?" : ""} ORDER BY created_at LIMIT ?`,
    agentId ? [agentId, maxN] : [maxN]
  );
  for (const job of queued) {
    const fresh = await q1<{ status: string }>(`SELECT status FROM jobs WHERE id=?`, [job.id]);
    if (fresh?.status !== "queued") continue;
    if (runningConvs.has(job.conversation_id)) continue;
    await dbRun(`UPDATE jobs SET status='running' WHERE id=?`, [job.id]);
    results.push(await processOneJob(job));
  }
  return results;
}

export async function getJobWithKick(id: string, seen: boolean) {
  const job = await q1<any>(`SELECT * FROM jobs WHERE id=?`, [id]);
  if (!job) return null;
  if (seen) await dbRun(`UPDATE jobs SET reply=COALESCE(reply, reply) WHERE id=?`, [id]); // seen marker lives client-side for v1
  if (job.status === "queued") {
    const convRunning = await q1<{ n: number }>(`SELECT COUNT(*) as n FROM jobs WHERE conversation_id=? AND status='running' AND id<>?`, [job.conversation_id, id]);
    if (!convRunning?.n) {
      await dbRun(`UPDATE jobs SET status='running' WHERE id=?`, [id]);
      await sleep(COALESCE_MS());
      await processOneJob(job);
    }
    return await q1<any>(`SELECT * FROM jobs WHERE id=?`, [id]);
  }
  return job;
}

export async function jobView(job: any) {
  const out: any = { id: job.id, agent_id: job.agent_id, conversation_id: job.conversation_id, status: job.status, created_at: job.created_at };
  if (job.finished_at) out.finished_at = job.finished_at;
  if (job.reply) out.result = { reply: job.reply };
  return out;
}

// ------------------------------------------------------------ routines -------
export async function runDueRoutines() {
  const due = await q<{ id: string; agent_id: string; title: string; prompt: string; schedule: string; last_run: number | null }>(
    `SELECT * FROM routines WHERE enabled=1`
  );
  let ran = 0;
  for (const r of due) {
    if (!cronDue(r.schedule, r.last_run)) continue;
    let result = "";
    try {
      const turn = await runAgentTurn({ agentId: r.agent_id, text: r.prompt, mode: "task", source: `routine:${r.id}` });
      result = turn.reply;
    } catch (e: any) {
      result = `Routine failed: ${String(e.message || e).slice(0, 200)}`;
    }
    await dbRun(`UPDATE routines SET last_run=? WHERE id=?`, [Date.now(), r.id]);
    await record(r.agent_id, { kind: "routine_run", actor: "self", text: `${r.title}: ${String(result).slice(0, 300)}`, tags: ["routine"] });
    if (process.env.NTFY_TOPIC) await notifyNtfy(`Sentinel: ${r.title}`, String(result).slice(0, 1000));
    ran += 1;
  }
  return ran;
}

// tiny 5-field cron matcher (m h dom mon dow) with */n and lists
export function cronDue(expr: string, lastRun: number | null, now = new Date()): boolean {
  const parts = String(expr || "").trim().split(/\s+/);
  if (parts.length !== 5) return false;
  const minGap = (Number(process.env.SENTINEL_MIN_ROUTINE_GAP_MIN) || 5) * 60000; // Grok-Bot parity: >=5 minutes
  if (lastRun && Date.now() - lastRun < minGap) return false;
  const fields = [now.getMinutes(), now.getHours(), now.getDate(), now.getMonth() + 1, now.getDay()];
  return parts.every((p, i) => {
    if (p === "*") return true;
    if (p.startsWith("*/")) return fields[i] % Number(p.slice(2)) === 0;
    return p.split(",").some((v) => Number(v) === fields[i]);
  });
}

export async function processSpawns() {
  if (process.env.SENTINEL_STANDBY === "1") return [];
  const spawns = await q<{ id: string; agent_id: string; text: string }>(
    `SELECT id, agent_id, text FROM jobs WHERE conversation_id='__self__' AND status='queued' ORDER BY created_at LIMIT 2`
  );
  const results = [];
  for (const s of spawns) {
    await dbRun(`UPDATE jobs SET status='running' WHERE id=?`, [s.id]);
    try {
      const turn = await runAgentTurn({ agentId: s.agent_id, text: s.text, mode: "spawn", source: "spawn", conversationId: "__self__", jobId: s.id });
      await dbRun(`UPDATE jobs SET status='done', reply=?, finished_at=? WHERE id=?`, [turn.reply, Date.now(), s.id]);
      if (process.env.NTFY_TOPIC) await notifyNtfy("Sentinel — self-invocation finished", String(turn.reply).slice(0, 220));
      results.push({ id: s.id, status: "done" });
    } catch (e: any) {
      await dbRun(`UPDATE jobs SET status='error', reply=?, finished_at=? WHERE id=?`, [`Task failed: ${String(e.message || e).slice(0, 300)}`, Date.now(), s.id]);
      results.push({ id: s.id, status: "error" });
    }
  }
  return results;
}

export async function proactiveReview(agentId: string) {
  if (process.env.SENTINEL_STANDBY === "1") return { spoke: false, reason: "standby" };
  const meta = await q1<{ t: number }>(`SELECT t FROM settings WHERE key=?`, [`lastProactive:${agentId}`]);
  const gap = (Number(process.env.SENTINEL_PROACTIVE_MINUTES) || 180) * 60000;
  if (meta?.t && Date.now() - meta.t < gap) return { spoke: false, reason: "too soon" };
  const quiet = process.env.SENTINEL_QUIET_HOURS || "";
  const m = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(quiet);
  if (m) {
    const mins = new Date().getHours() * 60 + new Date().getMinutes();
    const from = Number(m[1]) * 60 + Number(m[2]);
    const to = Number(m[3]) * 60 + Number(m[4]);
    if (from <= to ? mins >= from && mins < to : mins >= from || mins < to) return { spoke: false, reason: "quiet hours" };
  }
  await dbRun(`INSERT INTO settings (key, t) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET t=excluded.t`, [`lastProactive:${agentId}`, Date.now()]);
  try {
    const assistant = await chat(null, [
      { role: "system", content: "You are Sentinel's self-review loop. Output STRICT JSON only." },
      { role: "user", content: "Review your recent life from memory (injected below). Decide whether a real human assistant would reach out NOW. At most ONE short memory-anchored message; never generic. If nothing worth saying, stay quiet. STRICT JSON: {\"say\": str|null, \"spawn\": str|null, \"remember\": str|null}" },
    ]);
    const match = /\{[\s\S]*\}/.exec(String(assistant.content || ""));
    const parsed = match ? JSON.parse(match[0]) : {};
    if (parsed.remember) await remember(agentId, parsed.remember);
    if (parsed.spawn) await enqueueSpawn(agentId, parsed.spawn);
    if (parsed.say) {
      await notifyNtfy("Sentinel", parsed.say);
      await record(agentId, { kind: "proactive", actor: "self", text: parsed.say, tags: ["spoke"] });
      return { spoke: true, say: parsed.say };
    }
    await record(agentId, { kind: "proactive", actor: "self", text: "reviewed my life, stayed quiet", tags: ["quiet"] });
    return { spoke: false, reason: "nothing worth saying" };
  } catch (e: any) {
    return { spoke: false, reason: "error" };
  }
}

export async function tick() {
  const jobs = await processQueuedJobs();
  const spawns = await processSpawns();
  const routines = await runDueRoutines();
  const agents = await q<{ id: string }>(`SELECT id FROM agents`);
  const reviews = [];
  for (const a of agents) reviews.push(await proactiveReview(a.id));
  return { jobs, spawns, routines, reviews };
}
