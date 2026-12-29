// MCP (Model Context Protocol) connectors — remote HTTP JSON-RPC 2.0 servers
// added by URL with an optional bearer token. Command+args transports belong
// on the user's node (see node-agent), not on read-only serverless.
import { ensureDb } from "@/lib/db";
import { open, seal } from "@/lib/crypto";
import { ulid } from "@/lib/ids";

export interface Connector {
  id: string;
  name: string;
  url: string;
  has_token: boolean;
  perms: { allowTools?: string[] };
}

export async function addConnector(userId: string, name: string, url: string, tokenValue: string, perms: Record<string, unknown>): Promise<Connector> {
  const db = await ensureDb();
  const id = ulid();
  await db.exec(
    "INSERT INTO sg_connectors (id, user_id, name, url, token_enc, perms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [id, userId, name, url.replace(/\/$/, ""), tokenValue ? seal(tokenValue) : "", JSON.stringify(perms ?? {}), Date.now()],
  );
  return { id, name, url, has_token: Boolean(tokenValue), perms: (perms ?? {}) as Connector["perms"] };
}

export async function listConnectors(userId: string): Promise<Connector[]> {
  const db = await ensureDb();
  const rows = await db.q("SELECT * FROM sg_connectors WHERE user_id = ? ORDER BY created_at", [userId]);
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    url: String(r.url),
    has_token: Boolean(String(r.token_enc ?? "")),
    perms: JSON.parse(String(r.perms || "{}")),
  }));
}

export async function deleteConnector(userId: string, id: string): Promise<void> {
  const db = await ensureDb();
  await db.exec("DELETE FROM sg_connectors WHERE id = ? AND user_id = ?", [id, userId]);
}

async function rpc<T>(url: string, tokenValue: string, method: string, params: Record<string, unknown>, timeoutMs = 20_000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...(tokenValue ? { authorization: `Bearer ${tokenValue}` } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", id: Math.floor(Math.random() * 1e9), method, params }),
      signal: controller.signal,
    });
    const json = (await res.json()) as { result?: T; error?: { message: string } };
    if (json.error) throw new Error(json.error.message);
    return json.result as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function connectorToken(userId: string, id: string): Promise<string> {
  const db = await ensureDb();
  const rows = await db.q("SELECT token_enc FROM sg_connectors WHERE id = ? AND user_id = ?", [id, userId]);
  const row = rows[0];
  if (!row) throw new Error("connector not found");
  return String(row.token_enc) ? open(String(row.token_enc)) : "";
}

export async function listTools(userId: string, connectorId: string): Promise<unknown> {
  const token = await connectorToken(userId, connectorId);
  const db = await ensureDb();
  const rows = await db.q("SELECT url FROM sg_connectors WHERE id = ? AND user_id = ?", [connectorId, userId]);
  const url = String(rows[0]!.url);
  return await rpc(url, token, "tools/list", {});
}

export async function callTool(userId: string, connectorId: string, tool: string, args: Record<string, unknown>): Promise<unknown> {
  const db = await ensureDb();
  const rows = await db.q("SELECT url, perms FROM sg_connectors WHERE id = ? AND user_id = ?", [connectorId, userId]);
  const row = rows[0];
  if (!row) throw new Error("connector not found");
  const perms = JSON.parse(String(row.perms || "{}")) as { allowTools?: string[] };
  if (perms.allowTools && perms.allowTools.length > 0 && !perms.allowTools.includes(tool)) {
    throw new Error(`tool "${tool}" not permitted for this connector`);
  }
  const token = await connectorToken(userId, connectorId);
  return await rpc(String(row.url), token, "tools/call", { name: tool, arguments: args }, 60_000);
}
