// Browser-use pool: hosted browser providers (Browserbase today, any CDP URL
// tomorrow) with the SAME multi-key circuit breaker as the AI pool. Multiple
// accounts = more concurrency and more quota; selection is instant (clock math
// + LRU), failover is same-request.
import { ensureDb, type Row } from "@/lib/db";
import { open, seal } from "@/lib/crypto";
import { ulid } from "@/lib/ids";
import { Cdp } from "@/lib/cdp";

export interface BrowserProvider {
  id: string;
  name: string;
  kind: "browserbase" | "cdp";
  base_url: string;
}

interface BKey {
  id: string;
  key_enc: string;
  project_id: string;
  status: string;
  limited_until: number;
  last_used_at: number;
}

function rowToBKey(row: Row): BKey {
  return {
    id: String(row.id),
    key_enc: String(row.key_enc),
    project_id: String(row.project_id ?? ""),
    status: String(row.status ?? "healthy"),
    limited_until: Number(row.limited_until ?? 0),
    last_used_at: Number(row.last_used_at ?? 0),
  };
}

export async function addBrowserProvider(
  userId: string,
  name: string,
  kind: BrowserProvider["kind"],
  baseUrl: string,
): Promise<BrowserProvider> {
  const db = await ensureDb();
  const id = ulid();
  await db.exec(
    "INSERT INTO sg_browser_providers (id, user_id, name, kind, base_url, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [id, userId, name, kind, baseUrl, Date.now()],
  );
  return { id, name, kind, base_url: baseUrl };
}

export async function addBrowserKey(
  userId: string,
  providerId: string,
  label: string,
  apiKey: string,
  projectId: string,
): Promise<{ id: string }> {
  const db = await ensureDb();
  const id = ulid();
  await db.exec(
    "INSERT INTO sg_browser_keys (id, user_id, provider_id, label, key_enc, project_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'healthy', ?)",
    [id, userId, providerId, label, seal(apiKey), projectId, Date.now()],
  );
  return { id };
}

export async function deleteBrowserKey(userId: string, keyId: string): Promise<void> {
  const db = await ensureDb();
  await db.exec("DELETE FROM sg_browser_keys WHERE id = ? AND user_id = ?", [keyId, userId]);
}

export async function listBrowserProviders(userId: string): Promise<BrowserProvider[]> {
  const db = await ensureDb();
  const rows = await db.q("SELECT * FROM sg_browser_providers WHERE user_id = ? ORDER BY created_at", [userId]);
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    kind: String(r.kind) as BrowserProvider["kind"],
    base_url: String(r.base_url),
  }));
}

async function usableKeys(userId: string, providerId: string): Promise<BKey[]> {
  const db = await ensureDb();
  const rows = await db.q(
    "SELECT * FROM sg_browser_keys WHERE user_id = ? AND provider_id = ? ORDER BY created_at",
    [userId, providerId],
  );
  const keys = rows.map(rowToBKey);
  const now = Date.now();
  for (const k of keys) {
    if (k.status !== "healthy" && k.status !== "disabled" && k.limited_until <= now) {
      k.status = "healthy";
      await db.exec("UPDATE sg_browser_keys SET status = 'healthy', limited_until = 0 WHERE id = ?", [k.id]);
    }
  }
  return keys.filter((k) => k.status === "healthy").sort((a, b) => a.last_used_at - b.last_used_at);
}

async function markBKeyFailure(keyId: string, status: number, message: string): Promise<void> {
  const db = await ensureDb();
  const now = Date.now();
  const limited = status === 429 ? now + 10 * 60 * 1000 : status === 401 || status === 403 ? 0 : now + 60_000;
  const newStatus = status === 401 || status === 403 ? "disabled" : status === 429 ? "limited" : "error";
  await db.exec(
    "UPDATE sg_browser_keys SET status = ?, limited_until = ?, last_error = ?, failures = failures + 1 WHERE id = ?",
    [newStatus, limited, message.slice(0, 400), keyId],
  );
}

export interface BrowserSession {
  cdp: Cdp;
  sessionId: string;
  keyId: string;
  bbSessionId?: string;
}

// Acquire a live browser session: create one via the provider REST API
// (Browserbase) or use a direct CDP URL, then attach our CDP driver.
export async function acquireBrowser(
  userId: string,
  providerId: string,
  cdpUrlOverride?: string,
): Promise<BrowserSession> {
  const db = await ensureDb();
  const provRows = await db.q("SELECT * FROM sg_browser_providers WHERE id = ? AND user_id = ?", [providerId, userId]);
  const prov = provRows[0];
  if (!prov) throw new Error("browser provider not found");
  const keys = await usableKeys(userId, String(prov.id));
  if (keys.length === 0) throw new Error("no healthy browser keys — add more keys/accounts or wait for recovery");

  const kind = String(prov.kind) as BrowserProvider["kind"];
  const baseUrl = String(prov.base_url).replace(/\/$/, "");
  let lastError = "";

  for (const key of keys.slice(0, 3)) {
    const apiKey = open(key.key_enc);
    try {
      if (cdpUrlOverride) {
        const cdp = new Cdp(cdpUrlOverride);
        const sessionId = await cdp.createSession();
        await db.exec("UPDATE sg_browser_keys SET last_used_at = ?, successes = successes + 1 WHERE id = ?", [Date.now(), key.id]);
        return { cdp, sessionId, keyId: key.id };
      }
      if (kind === "cdp") {
        // base_url IS the CDP endpoint (e.g. a node agent exposing CDP, or browserless)
        const cdp = new Cdp(baseUrl);
        const sessionId = await cdp.createSession();
        await db.exec("UPDATE sg_browser_keys SET last_used_at = ?, successes = successes + 1 WHERE id = ?", [Date.now(), key.id]);
        return { cdp, sessionId, keyId: key.id };
      }
      // Browserbase: create a session, then use its CDP connect URL
      const res = await fetch(`${baseUrl}/sessions`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-bb-api-key": apiKey },
        body: JSON.stringify(key.project_id ? { projectId: key.project_id } : {}),
      });
      if (!res.ok) {
        lastError = `create session ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`;
        await markBKeyFailure(key.id, res.status, lastError);
        continue;
      }
      const session = (await res.json()) as { id: string; connectUrl?: string };
      const connectUrl =
        session.connectUrl ??
        `wss://connect.browserbase.com?sessionId=${session.id}&apiKey=${encodeURIComponent(apiKey)}`;
      const cdp = new Cdp(connectUrl);
      const sessionId = await cdp.createSession();
      await db.exec("UPDATE sg_browser_keys SET last_used_at = ?, successes = successes + 1 WHERE id = ?", [Date.now(), key.id]);
      return { cdp, sessionId, keyId: key.id, bbSessionId: session.id };
    } catch (err) {
      lastError = err instanceof Error ? err.message : "browser acquire failed";
      await markBKeyFailure(key.id, 0, lastError);
    }
  }
  throw new Error(`could not acquire a browser session (${lastError})`);
}

export async function releaseBrowser(session: BrowserSession): Promise<void> {
  session.cdp.close();
  // Browserbase sessions end when released by the provider's timeout; nothing
  // else to clean up from the read-only side.
}
