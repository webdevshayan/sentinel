// Sentinel memory — the per-agent subconscious. Append-only lifetime journal
// + curated facts/goals + keyword-overlap retrieval. Everything an agent does
// is journalled BEFORE anything else happens; nothing is ever deleted.

import { q, q1, run } from "@/db";
import { uid } from "@/lib/seal";

const STOP = new Set(
  "a an the and or of to in on for with is are was were be been i you he she it we they my your this that at as by from about".split(" ")
);
const tokenize = (s: string) =>
  String(s || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w));

export type Event = { id: string; agent_id: string; t: string; kind: string; actor: string; text: string; tags: string[] };

export async function record(agentId: string, event: { kind: string; actor?: string; text: string; tags?: string[] }): Promise<Event> {
  const ev: Event = {
    id: uid("ev-"),
    agent_id: agentId,
    t: new Date().toISOString(),
    kind: event.kind,
    actor: event.actor ?? "user",
    text: String(event.text ?? ""),
    tags: event.tags ?? [],
  };
  await run(`INSERT INTO events (id, agent_id, t, kind, actor, text, tags) VALUES (?,?,?,?,?,?,?)`, [
    ev.id, ev.agent_id, ev.t, ev.kind, ev.actor, ev.text, JSON.stringify(ev.tags),
  ]);
  return ev;
}

export async function readAllEvents(agentId: string, limit = 500): Promise<Event[]> {
  const rows = await q<{ id: string; agent_id: string; t: string; kind: string; actor: string; text: string; tags: string }>(
    `SELECT * FROM events WHERE agent_id=? ORDER BY t DESC LIMIT ?`,
    [agentId, limit]
  );
  return rows
    .map((r) => ({ ...r, tags: JSON.parse(r.tags || "[]") }))
    .sort((a, b) => (a.t < b.t ? -1 : 1));
}

// TF-IDF-lite retrieval over the journal (rare tokens weigh more, recency boosts)
export async function recall(agentId: string, query: string, k = 12): Promise<Event[]> {
  const events = await readAllEvents(agentId, 1000);
  const qTokens = [...new Set(tokenize(query))];
  if (!qTokens.length) return events.slice(-k);
  const df = new Map<string, number>();
  const tokenized = events.map((e) => {
    const toks = [...new Set(tokenize(`${e.text} ${e.kind} ${e.tags.join(" ")}`))];
    for (const t of toks) df.set(t, (df.get(t) || 0) + 1);
    return toks;
  });
  const N = Math.max(events.length, 1);
  return events
    .map((e, i) => {
      let score = 0;
      for (const t of qTokens) if (tokenized[i].includes(t)) score += Math.log(N / (1 + (df.get(t) || 0))) + 0.5;
      const ageDays = (Date.now() - new Date(e.t).getTime()) / 86400000;
      score += Math.max(0, 1.5 - ageDays / 30);
      return { e, score };
    })
    .filter((s) => s.score > 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map((s) => s.e);
}

export async function remember(agentId: string, fact: string, importance = "normal"): Promise<boolean> {
  const clean = String(fact || "").trim();
  if (!clean) return false;
  const existing = await q1(`SELECT id FROM facts WHERE agent_id=? AND lower(text)=lower(?)`, [agentId, clean]);
  if (!existing) {
    await run(`INSERT INTO facts (id, agent_id, text, importance, t) VALUES (?,?,?,?,?)`, [
      uid("f-"), agentId, clean, importance, new Date().toISOString(),
    ]);
  }
  await record(agentId, { kind: "fact", actor: "self", text: clean, tags: ["core"] });
  return true;
}

export async function setGoal(agentId: string, text: string, status = "open"): Promise<void> {
  const clean = String(text || "").trim();
  const existing = await q1(`SELECT id FROM goals WHERE agent_id=? AND lower(text)=lower(?)`, [agentId, clean]);
  if (existing) await run(`UPDATE goals SET status=?, t=? WHERE id=?`, [status, new Date().toISOString(), existing.id]);
  else await run(`INSERT INTO goals (id, agent_id, text, status, t) VALUES (?,?,?,?,?)`, [uid("g-"), agentId, clean, status, new Date().toISOString()]);
  await record(agentId, { kind: "goal", actor: "self", text: `${status}: ${clean}` });
}

// the block injected into EVERY LLM call for this agent
export async function coreContext(agentId: string, recentK = 10) {
  const facts = await q<{ text: string }>(`SELECT text FROM facts WHERE agent_id=? ORDER BY importance DESC, t DESC LIMIT 40`, [agentId]);
  const goals = await q<{ text: string }>(`SELECT text FROM goals WHERE agent_id=? AND status='open' ORDER BY t LIMIT 20`, [agentId]);
  const recent = await readAllEvents(agentId, recentK);
  const total = await q1<{ n: number }>(`SELECT COUNT(*) as n FROM events WHERE agent_id=?`, [agentId]);
  return {
    coreFacts: facts.map((f) => f.text),
    goals: goals.map((g) => g.text),
    recent: recent.map((e) => `[${e.t}] ${e.kind}: ${String(e.text).slice(0, 300)}`),
    totalEvents: total?.n ?? 0,
  };
}

export async function memorySummary(agentId: string) {
  const total = await q1<{ n: number }>(`SELECT COUNT(*) as n FROM events WHERE agent_id=?`, [agentId]);
  const facts = await q1<{ n: number }>(`SELECT COUNT(*) as n FROM facts WHERE agent_id=?`, [agentId]);
  const goals = await q1<{ n: number }>(`SELECT COUNT(*) as n FROM goals WHERE agent_id=? AND status='open'`, [agentId]);
  return { totalEvents: total?.n ?? 0, coreFacts: facts?.n ?? 0, openGoals: goals?.n ?? 0 };
}
