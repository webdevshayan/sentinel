#!/usr/bin/env node
// Sentinel box-bridge — run this on YOUR machine (VPS, Termux phone, Arch
// desktop) so Sentinel stores files there. Zero dependencies, Node 18+.
//
//   SENTINEL_SECRET=your-shared-secret FILES_DIR=~/sentinel-files PORT=8788 node box-bridge.mjs
//
// Endpoints (auth: x-sentinel-secret header):
//   PUT  /files/<agent>/<path>   store a file
//   GET  /files/<agent>/<path>   read a file
//   GET  /files?agent=<id>       list files (names + sizes only)
//   DELETE /files/<agent>/<path> delete a file
// Path traversal is blocked; the agent never runs on your box — only these
// file operations reach it.

import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";

const SECRET = process.env.SENTINEL_SECRET || "";
const ROOT = path.resolve(process.env.FILES_DIR || "./sentinel-files");
const PORT = Number(process.env.PORT) || 8788;

if (!SECRET) {
  console.error("error: SENTINEL_SECRET is required (share it with the cloud app)");
  process.exit(1);
}

const safe = (p) => {
  const clean = String(p || "").replace(/\\/g, "/").split("/").filter((s) => s && s !== "." && s !== "..").join("/");
  if (!clean) throw new Error("bad path");
  const full = path.resolve(ROOT, clean);
  if (!full.startsWith(ROOT)) throw new Error("path escapes root");
  return full;
};

const server = http.createServer(async (req, res) => {
  const auth = String(req.headers["x-sentinel-secret"] || "");
  if (auth !== SECRET) {
    res.writeHead(401, { "content-type": "application/json" });
    return res.end(JSON.stringify({ error: "bad or missing x-sentinel-secret" }));
  }
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (req.method === "GET" && url.pathname === "/files" && !url.pathname.endsWith("/")) {
      // listing: /files?agent=x -> walk ROOT/x
      const agent = url.searchParams.get("agent") || "";
      const dir = safe(agent);
      const out = [];
      async function walk(d, rel) {
        for (const e of await fs.readdir(d, { withFileTypes: true })) {
          const full = path.join(d, e.name);
          if (e.isDirectory()) await walk(full, `${rel}${e.name}/`);
          else {
            const st = await fs.stat(full);
            out.push({ path: `${rel}${e.name}`, size: st.size, modified: st.mtimeMs });
          }
        }
      }
      await walk(dir, agent ? `${agent}/` : "");
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ files: out }));
    }
    const m = /^\/files\/(.+)$/.exec(url.pathname);
    if (!m) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ service: "sentinel-box-bridge", status: "ok" }));
    }
    const full = safe(decodeURIComponent(m[1]));
    if (req.method === "PUT" || req.method === "POST") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      await fs.mkdir(full.slice(0, full.lastIndexOf("/")), { recursive: true });
      await fs.writeFile(full, Buffer.concat(chunks));
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ stored: true, path: m[1] }));
    }
    if (req.method === "GET") {
      const data = await fs.readFile(full);
      res.writeHead(200, { "content-type": "application/octet-stream" });
      return res.end(data);
    }
    if (req.method === "DELETE") {
      await fs.rm(full, { force: true });
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ removed: true }));
    }
    res.writeHead(405, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "method not allowed" }));
  } catch (e) {
    res.writeHead(400, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: String(e.message || e) }));
  }
});

await fs.mkdir(ROOT, { recursive: true });
server.listen(PORT, () => console.log(`[box-bridge] listening on :${PORT} — files under ${ROOT}`));
