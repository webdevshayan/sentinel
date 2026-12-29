// Sentinel files — the USER decides where their files live.
//   blob  — Vercel Blob (cloud default; BLOB_READ_WRITE_TOKEN auto-injected)
//   box   — the user's own machine (VPS / Termux phone / Arch desktop) via the
//           sentinel box-bridge (bridge/box-bridge.mjs) — BOX_URL + BOX_SECRET
//   s3    — any S3-compatible endpoint (AWS, MinIO, Cloudflare R2)
//   local — plain disk next to the app (desktop / Termux mode)

import { q, q1, run } from "@/db";
import { uid } from "@/lib/seal";

export type FilesBackend = "blob" | "box" | "s3" | "local";

export function activeBackend(): FilesBackend {
  const env = (process.env.FILES_BACKEND || "").trim() as FilesBackend;
  if (env && ["blob", "box", "s3", "local"].includes(env)) return env;
  return process.env.BLOB_READ_WRITE_TOKEN ? "blob" : process.env.BOX_URL ? "box" : process.env.S3_BUCKET ? "s3" : "local";
}

function safePath(p: string): string {
  const clean = String(p || "")
    .replace(/\\/g, "/")
    .split("/")
    .filter((s) => s && s !== "." && s !== "..")
    .join("/");
  if (!clean) throw new Error("path is required");
  return clean;
}

// ---------------------------------------------------------------- box -----
async function boxFetch(method: string, path: string, body?: Buffer): Promise<Response> {
  const base = (process.env.BOX_URL || "").replace(/\/+$/, "");
  const secret = process.env.BOX_SECRET || process.env.SENTINEL_SECRET || "";
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    return await fetch(`${base}/files/${path}`, {
      method,
      headers: { "x-sentinel-secret": secret, "content-type": "application/octet-stream" },
      body: method === "PUT" || method === "POST" ? new Uint8Array(body!) : undefined,
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

// ----------------------------------------------------------------- s3 -----
async function s3Signed(method: string, path: string, body?: Buffer, contentType = "application/octet-stream") {
  const { default: crypto } = await import("node:crypto");
  const endpoint = (process.env.S3_ENDPOINT || "").replace(/\/+$/, "");
  const bucket = process.env.S3_BUCKET || "";
  const access = process.env.S3_ACCESS_KEY || "";
  const secret = process.env.S3_SECRET_KEY || "";
  const region = process.env.S3_REGION || "us-east-1";
  const url = new URL(`${endpoint}/${bucket}/${path}`);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = crypto.createHash("sha256").update(body || "").digest("hex");
  const canonical = [method.toUpperCase(), url.pathname, "", `host:${url.host}`, `x-amz-content-sha256:${payloadHash}`, `x-amz-date:${amzDate}`].join("\n");
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, `${dateStamp}/${region}/s3/aws4_request`, crypto.createHash("sha256").update(canonical).digest("hex")].join("\n");
  const hmac = (k: any, d: string) => crypto.createHmac("sha256", k).update(d).digest();
  const kDate = hmac(`AWS4${secret}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = crypto.createHmac("sha256", kSigning).update(stringToSign).digest("hex");
  return fetch(url, {
    method: method.toUpperCase(),
    headers: {
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      "content-type": contentType,
      Authorization: `AWS4-HMAC-SHA256 Credential=${access}/${dateStamp}/${region}/s3/aws4_request, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
    body: method === "PUT" || method === "POST" ? new Uint8Array(body!) : undefined,
  });
}

// --------------------------------------------------------------- public ---
export async function putFile(agentId: string, rawPath: string, data: Buffer, mime = "application/octet-stream") {
  const path = safePath(rawPath);
  const backend = activeBackend();
  let url = "";
  if (backend === "blob") {
    const blob = await import("@vercel/blob");
    const res = await blob.put(`sentinel/${agentId}/${path}`, data, { access: "public", contentType: mime, addRandomSuffix: false });
    url = res.url;
  } else if (backend === "box") {
    const res = await boxFetch("PUT", `${agentId}/${path}`, data);
    if (!res.ok) throw new Error(`box refused: ${res.status} — is the box-bridge running on BOX_URL?`);
    url = `${process.env.BOX_URL}/files/${agentId}/${path}`;
  } else if (backend === "s3") {
    const res = await s3Signed("PUT", `${agentId}/${path}`, data, mime);
    if (!res.ok) throw new Error(`s3 refused: ${res.status}`);
    url = `${process.env.S3_ENDPOINT}/${process.env.S3_BUCKET}/${agentId}/${path}`;
  } else {
    const fs = await import("node:fs/promises");
    const dir = process.env.SENTINEL_FILES_DIR || "./data/files";
    const full = `${dir}/${agentId}/${path}`;
    await fs.mkdir(full.slice(0, full.lastIndexOf("/")), { recursive: true });
    await fs.writeFile(full, data);
    url = full;
  }
  await run(`INSERT INTO files (id, agent_id, backend, path, size, mime, url, created_at) VALUES (?,?,?,?,?,?,?,?)`, [
    uid("f"), agentId, backend, path, data.length, mime, url, Date.now(),
  ]);
  return { backend, path, url, size: data.length };
}

export async function getFile(agentId: string, rawPath: string): Promise<Buffer | null> {
  const path = safePath(rawPath);
  const row = await q1<{ backend: string; url: string }>(`SELECT backend, url FROM files WHERE agent_id=? AND path=? ORDER BY created_at DESC`, [agentId, path]);
  const backend = (row?.backend as FilesBackend) || activeBackend();
  if (backend === "box") {
    const res = await boxFetch("GET", `${agentId}/${path}`);
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  }
  if (backend === "s3") {
    const res = await s3Signed("GET", `${agentId}/${path}`);
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  }
  if (backend === "blob" && row?.url) {
    const res = await fetch(row.url);
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  }
  const fs = await import("node:fs/promises");
  try {
    return await fs.readFile(`${process.env.SENTINEL_FILES_DIR || "./data/files"}/${agentId}/${path}`);
  } catch {
    return null;
  }
}

export async function listFiles(agentId: string, limit = 100) {
  return q(`SELECT id, backend, path, size, mime, created_at FROM files WHERE agent_id=? ORDER BY created_at DESC LIMIT ?`, [agentId, limit]);
}
