#!/usr/bin/env node
// Standalone migration runner — same migrations the server auto-runs on boot.
// Usage: node scripts/migrate.mjs
import { readFile } from "node:fs/promises";
import { readdirSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const url = process.env.DATABASE_URL ?? process.env.TURSO_DATABASE_URL ?? "";
if (!url) {
  console.error("Set DATABASE_URL (libsql:// or postgres://) first.");
  process.exit(1);
}
const kind = url.startsWith("libsql://") || url.startsWith("file:") ? "sqlite" : "postgres";
const dir = path.join(process.cwd(), "migrations", kind);
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();

async function main() {
  if (kind === "sqlite") {
    const { createClient } = require("@libsql/client");
    const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN ?? process.env.DATABASE_AUTH_TOKEN ?? "" });
    for (const f of files) {
      const text = await readFile(path.join(dir, f), "utf8");
      const stmts = text.split(";").map((s) => s.replace(/--[^\n]*/g, "").trim()).filter(Boolean);
      await client.batch(stmts.map((sql) => ({ sql, args: [] })), "write");
    }
  } else {
    const pg = require("postgres");
    const sql = pg(url, { prepare: false });
    for (const f of files) {
      const text = await readFile(path.join(dir, f), "utf8");
      const stmts = text.split(";").map((s) => s.replace(/--[^\n]*/g, "").trim()).filter(Boolean);
      for (const stmt of stmts) await sql.unsafe(stmt);
    }
    await sql.end();
  }
  console.log(`migrated (${kind}): ${files.join(", ")}`);
}

main().catch((err) => {
  console.error("migration failed:", err.message);
  process.exit(1);
});
