// Storage nodes — the user's own hardware holding the agent's files: a VPS, a
// Termux phone, an Arch Linux desktop. Each node runs node-agent/ (a single
// zero-dependency Node script). Sentinel (read-only Vercel) never stores files
// itself unless no node is configured and Vercel Blob is attached.
import { ensureDb } from "@/lib/db";
import { open, seal } from "@/lib/crypto";
import { ulid } from "@/lib/ids";

export interface Node {
  id: string;
  name: string;
  kind: "vps" | "termux" | "desktop";
  url: string;
  status: string;
  last_seen_at: number;
}

function rowToNode(row: Record<string, unknown>): Node {
  return {
    id: String(row.id),
    name: String(row.name),
    kind: String(row.kind) as Node["kind"],
    url: String(row.url),
    status: String(row.status ?? "unknown"),
    last_seen_at: Number(row.last_seen_at ?? 0),
  };
}

export async function addNode(userId: string, name: string, kind: Node["kind"], url: string, secret: string): Promise<Node> {
  const db = await ensureDb();
  const id = ulid();
  await db.exec(
    "INSERT INTO sg_nodes (id, user_id, name, kind, url, secret_enc, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'unknown', ?)",
    [id, userId, name, kind, url.replace(/\/$/, ""), seal(secret), Date.now()],
  );
  return { id, name, kind, url, status: "unknown", last_seen_at: 0 };
}

export async function listNodes(userId: string): Promise<Node[]> {
  const db = await ensureDb();
  const rows = await db.q("SELECT id, name, kind, url, status, last_seen_at FROM sg_nodes WHERE user_id = ? ORDER BY created_at", [userId]);
  return rows.map(rowToNode);
}

export async function deleteNode(userId: string, id: string): Promise<void> {
  const db = await ensureDb();
  await db.exec("DELETE FROM sg_nodes WHERE id = ? AND user_id = ?", [id, userId]);
}

export async function nodeSecret(userId: string, id: string): Promise<string> {
  const db = await ensureDb();
  const rows = await db.q("SELECT secret_enc FROM sg_nodes WHERE id = ? AND user_id = ?", [id, userId]);
  const row = rows[0];
  if (!row) throw new Error("node not found");
  return open(String(row.secret_enc));
}

export async function nodeUrl(userId: string, id: string): Promise<string> {
  const db = await ensureDb();
  const rows = await db.q("SELECT url FROM sg_nodes WHERE id = ? AND user_id = ?", [id, userId]);
  const row = rows[0];
  if (!row) throw new Error("node not found");
  return String(row.url).replace(/\/$/, "");
}

export interface NodeCallResult<T = Record<string, unknown>> {
  ok: boolean;
  data?: T;
  error?: string;
}

export async function nodeCall<T = Record<string, unknown>>(
  userId: string,
  nodeId: string,
  path: string,
  body: Record<string, unknown>,
  timeoutMs = 30_000,
): Promise<NodeCallResult<T>> {
  const [url, secret] = await Promise.all([nodeUrl(userId, nodeId), nodeSecret(userId, nodeId)]);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${url}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const db = await ensureDb();
    await db.exec("UPDATE sg_nodes SET status = ?, last_seen_at = ? WHERE id = ?", [
      res.ok ? "online" : "error",
      Date.now(),
      nodeId,
    ]);
    // node-agent replies flat ({ok, ...payload}); accept both flat and {ok, data}
    const { ok, error, data, ...payload } = json as { ok?: boolean; error?: string; data?: Record<string, unknown> };
    return {
      ok: Boolean(ok),
      data: (data ?? payload) as T | undefined,
      error: error ?? (res.ok ? undefined : `node HTTP ${res.status}`),
    };
  } catch (err) {
    const db = await ensureDb();
    await db.exec("UPDATE sg_nodes SET status = ?, last_seen_at = ? WHERE id = ?", [
      "offline",
      Date.now(),
      nodeId,
    ]);
    return { ok: false, error: err instanceof Error ? err.message : "node unreachable" };
  } finally {
    clearTimeout(timer);
  }
}
