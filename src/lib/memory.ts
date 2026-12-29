// Per-agent persistent memory — the durable working context that is distinct
// from chat history. Agents update it as they work; users can view, edit,
// delete, and export it. Retrieval is keyword-scored (deterministic, zero
// external deps); the LLM sees the top slice.
import { ensureDb } from "@/lib/db";
import { ulid } from "@/lib/ids";

export interface Memory {
  id: string;
  agent_id: string;
  kind: "fact" | "preference" | "process" | "goal";
  text: string;
  created_at: number;
}

export async function addMemory(
  userId: string,
  agentId: string,
  kind: Memory["kind"],
  text: string,
): Promise<Memory> {
  const db = await ensureDb();
  const id = ulid();
  await db.exec(
    "INSERT INTO sg_memories (id, user_id, agent_id, kind, text, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [id, userId, agentId, kind, text.slice(0, 2000), Date.now()],
  );
  return { id, agent_id: agentId, kind, text, created_at: Date.now() };
}

export async function listMemories(userId: string, agentId: string): Promise<Memory[]> {
  const db = await ensureDb();
  const rows = await db.q(
    "SELECT id, agent_id, kind, text, created_at FROM sg_memories WHERE user_id = ? AND agent_id = ? ORDER BY created_at DESC LIMIT 200",
    [userId, agentId],
  );
  return rows.map((r) => ({
    id: String(r.id),
    agent_id: String(r.agent_id),
    kind: String(r.kind) as Memory["kind"],
    text: String(r.text),
    created_at: Number(r.created_at),
  }));
}

export async function deleteMemory(userId: string, id: string): Promise<void> {
  const db = await ensureDb();
  await db.exec("DELETE FROM sg_memories WHERE id = ? AND user_id = ?", [id, userId]);
}

export async function forgetAgent(userId: string, agentId: string): Promise<number> {
  const db = await ensureDb();
  const rows = await db.q("SELECT COUNT(*) as n FROM sg_memories WHERE user_id = ? AND agent_id = ?", [userId, agentId]);
  await db.exec("DELETE FROM sg_memories WHERE user_id = ? AND agent_id = ?", [userId, agentId]);
  return rows.length > 0 ? Number(rows[0]!.n) : 0;
}

const STOP = new Set([
  "the","a","an","and","or","but","to","of","in","on","for","with","is","are","was","were","be","been","it","this","that","as","at","by","from","we","i","you","our","your","my",
]);

export function scoreMemory(memory: Memory, query: string): number {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !STOP.has(t));
  const text = memory.text.toLowerCase();
  let score = 0;
  for (const term of terms) if (text.includes(term)) score += term.length > 5 ? 2 : 1;
  return score;
}

export async function retrieveMemories(userId: string, agentId: string, query: string, limit = 12): Promise<Memory[]> {
  const all = await listMemories(userId, agentId);
  const scored = all
    .map((m) => ({ m, s: scoreMemory(m, query) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map((x) => x.m);
  return scored;
}
