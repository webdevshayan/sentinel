// Database driver dispatch.
//
// Sentinel is Turso-first: a libsql:// (Turso) URL drives @libsql/client with the
// SQLite schema in migrations/sqlite/. A postgres:// URL drives postgres.js with
// migrations/postgres/. The SQL we write at call sites is dialect-neutral on
// purpose: ULID TEXT ids, JSON as TEXT, epoch-ms INTEGERs, RETURNING supported
// by both engines. This lets Sentinel run today on any Postgres URL and become
// native-Turso by flipping DATABASE_URL — zero code change.
import { readFile } from "node:fs/promises";
import path from "node:path";

export type Row = Record<string, unknown>;

interface Adapter {
  kind: "libsql" | "postgres";
  q(sql: string, params?: unknown[]): Promise<Row[]>;
  exec(sql: string, params?: unknown[]): Promise<void>;
  batch(statements: { sql: string; params?: unknown[] }[]): Promise<void>;
}

const globalStore = globalThis as unknown as { __sentinelDb?: Adapter };

function libsqlAdapter(url: string, authToken: string): Adapter {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createClient } = require("@libsql/client") as typeof import("@libsql/client");
  const client = createClient({ url, authToken });
  type InValue = import("@libsql/client").InValue;
  return {
    kind: "libsql",
    async q(sql, params = []) {
      const res = await client.execute({ sql, args: params as InValue[] });
      return res.rows as unknown as Row[];
    },
    async exec(sql, params = []) {
      await client.execute({ sql, args: params as InValue[] });
    },
    async batch(statements) {
      await client.batch(
        statements.map((s) => ({ sql: s.sql, args: (s.params ?? []) as InValue[] })),
        "write",
      );
    },
  };
}

function postgresAdapter(url: string): Adapter {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const pg = require("postgres") as (url: string, opts?: Record<string, unknown>) => {
    unsafe(q: string, params?: unknown[]): Promise<Row[]>;
    end(): Promise<void>;
  };
  const sql = pg(url, { max: 3, idle_timeout: 20, prepare: false });
  // Call sites use `?` placeholders (dialect-neutral); postgres.js wants $n.
  // Safe here: no SQL string in the codebase contains a literal `?`.
  const toPg = (text: string): string => {
    let i = 0;
    return text.replace(/\?/g, () => `$${++i}`);
  };
  return {
    kind: "postgres",
    async q(sqlText, params = []) {
      return await sql.unsafe(toPg(sqlText), params);
    },
    async exec(sqlText, params = []) {
      await sql.unsafe(toPg(sqlText), params);
    },
    async batch(statements) {
      for (const s of statements) await sql.unsafe(toPg(s.sql), s.params ?? []);
    },
  };
}

export function dbUrl(): string {
  return (
    process.env.DATABASE_URL ??
    process.env.TURSO_DATABASE_URL ??
    (process.env.TURSO_AUTH_TOKEN ? "libsql://" : "")
  );
}

export function db(): Adapter {
  if (globalStore.__sentinelDb) return globalStore.__sentinelDb;
  const url = dbUrl();
  if (!url) {
    throw new Error(
      "No DATABASE_URL configured. Set DATABASE_URL to a libsql:// (Turso) or postgres:// URL.",
    );
  }
  // Turso auth token. TURSO_AUTH_TOKEN is the documented name; DATABASE_AUTH_TOKEN
  // is accepted as an alias — it is the name the Vercel dashboard integration
  // provisions, and the brain must not 401 against Turso just because the token
  // landed under that key.
  const authToken = process.env.TURSO_AUTH_TOKEN ?? process.env.DATABASE_AUTH_TOKEN ?? "";
  const adapter = url.startsWith("libsql://") || url.startsWith("file:")
    ? libsqlAdapter(url, authToken)
    : postgresAdapter(url);
  globalStore.__sentinelDb = adapter;
  return adapter;
}

let migrated = false;

async function runMigrations(): Promise<void> {
  const adapter = db();
  const dir = path.join(process.cwd(), "migrations", adapter.kind === "libsql" ? "sqlite" : "postgres");
  let entries: string[] = [];
  try {
    entries = (await import("node:fs")).readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  } catch {
    return; // migrations folder absent (e.g. traced build) — assume managed externally
  }
  for (const file of entries) {
    const text = await readFile(path.join(dir, file), "utf8");
    const statements = text
      .split(";")
      .map((s) => s.replace(/--[^\n]*/g, "").trim())
      .filter(Boolean);
    for (const stmt of statements) await adapter.exec(stmt);
  }
}

export async function ensureDb(): Promise<Adapter> {
  const adapter = db();
  if (!migrated) {
    migrated = true;
    try {
      await runMigrations();
    } catch (err) {
      migrated = false;
      throw err;
    }
  }
  return adapter;
}
