// Sentinel persistence — ONE schema, THREE runtimes.
//   Turso (libSQL, edge)  — TURSO_DATABASE_URL + TURSO_AUTH_TOKEN  (Vercel/cloud)
//   File SQLite           — DB_PATH (default ./data/sentinel.db)   (VPS / Termux / desktop)
// libSQL speaks both; the exact same code runs on your phone and in the cloud.

import fs from "node:fs";
import { createClient, type Client } from "@libsql/client";

let _client: Client | null = null;

export function dbMode(): "turso" | "file" | "none" {
  if (process.env.TURSO_DATABASE_URL) return "turso";
  if (process.env.SENTINEL_DB_PATH || process.env.NODE_ENV !== "production") return "file";
  return "none"; // on Vercel without Turso: honest degradation, health reports it
}

export function db(): Client {
  if (_client) return _client;
  const mode = dbMode();
  if (mode === "turso") {
    _client = createClient({
      url: process.env.TURSO_DATABASE_URL!,
      authToken: process.env.TURSO_AUTH_TOKEN || undefined,
    });
  } else if (mode === "file") {
    const path = process.env.SENTINEL_DB_PATH || "./data/sentinel.db";
    try {
      fs.mkdirSync(path.slice(0, path.lastIndexOf("/")) || ".", { recursive: true });
    } catch {}
    _client = createClient({ url: `file:${path}` });
  } else {
    throw new Error(
      "no database configured — set TURSO_DATABASE_URL + TURSO_AUTH_TOKEN (Turso) or SENTINEL_DB_PATH (file)"
    );
  }
  return _client;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT DEFAULT '',
  system_prompt TEXT DEFAULT '', created_at INTEGER
);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, t TEXT NOT NULL,
  kind TEXT NOT NULL, actor TEXT DEFAULT '', text TEXT DEFAULT '', tags TEXT DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_events_agent ON events(agent_id, t);
CREATE TABLE IF NOT EXISTS facts (
  id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, text TEXT NOT NULL,
  importance TEXT DEFAULT 'normal', t TEXT
);
CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, text TEXT NOT NULL,
  status TEXT DEFAULT 'open', t TEXT
);
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY, agent_id TEXT DEFAULT 'main', conversation_id TEXT NOT NULL,
  text TEXT NOT NULL, status TEXT DEFAULT 'queued', reply TEXT,
  created_at INTEGER, finished_at INTEGER, absorbed_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_jobs_conv ON jobs(conversation_id, created_at);
CREATE TABLE IF NOT EXISTS routines (
  id TEXT PRIMARY KEY, agent_id TEXT DEFAULT 'main', title TEXT, prompt TEXT,
  schedule TEXT DEFAULT '*/15 * * * *', trigger_type TEXT DEFAULT 'cron',
  event_source TEXT DEFAULT '', enabled INTEGER DEFAULT 1, last_run INTEGER
);
CREATE TABLE IF NOT EXISTS vault (
  label TEXT PRIMARY KEY, s TEXT NOT NULL, iv TEXT NOT NULL, tag TEXT NOT NULL,
  expires_at INTEGER, one_time INTEGER DEFAULT 0, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS provider_keys (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, sealed TEXT NOT NULL,
  iv TEXT NOT NULL, tag TEXT NOT NULL, status TEXT DEFAULT 'healthy',
  cool_until INTEGER DEFAULT 0, last_error TEXT DEFAULT '', created_at INTEGER
);
CREATE TABLE IF NOT EXISTS browser_keys (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, sealed TEXT NOT NULL,
  iv TEXT NOT NULL, tag TEXT NOT NULL, status TEXT DEFAULT 'healthy',
  cool_until INTEGER DEFAULT 0, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY, s TEXT, iv TEXT, tag TEXT, value TEXT, t INTEGER
);
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY, agent_id TEXT DEFAULT 'main', backend TEXT NOT NULL,
  path TEXT NOT NULL, size INTEGER DEFAULT 0, mime TEXT DEFAULT '', url TEXT DEFAULT '', created_at INTEGER
);
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY, agent_id TEXT DEFAULT 'main', action TEXT NOT NULL,
  detail TEXT DEFAULT '', status TEXT DEFAULT 'pending',
  created_at INTEGER, decided_at INTEGER
);
`;

export async function ensureSchema(): Promise<Client> {
  const c = db();
  await c.executeMultiple(SCHEMA);
  return c;
}

// ---- small query helpers ----
export async function q<T = Record<string, unknown>>(sql: string, args: any[] = []): Promise<T[]> {
  const res = await db().execute({ sql, args });
  return res.rows as unknown as T[];
}
export async function q1<T = Record<string, unknown>>(sql: string, args: any[] = []): Promise<T | null> {
  const rows = await q<T>(sql, args);
  return rows[0] ?? null;
}
export async function run(sql: string, args: any[] = []): Promise<void> {
  await db().execute({ sql, args });
}
