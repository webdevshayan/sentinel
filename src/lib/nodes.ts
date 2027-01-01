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

/** SSRF guard: scheme check, literal/private IP rejection, and a DNS-resolve
 *  check so a hostname pointing at 169.254.169.254 or RFC1918 is refused. */
export async function assertPublicUrl(raw: string): Promise<void> {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error("invalid URL"); }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("only http(s) URLs are allowed");
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) {
    throw new Error("internal hosts are not allowed");
  }
  const isBlockedIp = (ip: string): boolean => {
    if (ip.includes(":")) {
      const v = ip.toLowerCase();
      return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80");
    }
    const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!m) return false;
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return a >= 224;
  };
  if (isBlockedIp(host)) throw new Error("private addresses are not allowed");
  try {
    const { promises: dns } = await import("node:dns");
    const addrs = await dns.lookup(host, { all: true });
    if (addrs.some((a) => isBlockedIp(a.address))) throw new Error("host resolves to a private address");
  } catch (e) {
    if (e instanceof Error && e.message === "host resolves to a private address") throw e;
    // unresolvable hosts fail the fetch itself
  }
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
  await assertPublicUrl(url);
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
