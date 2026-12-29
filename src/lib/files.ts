// File storage dispatch. The account decides where agent files live:
//   - a storage node they own (VPS / Termux phone / Arch desktop), or
//   - Vercel Blob (managed) when no node is configured.
// The active target is a per-account setting: files.node_id / or default.
import { ensureDb } from "@/lib/db";
import { listNodes, nodeCall } from "@/lib/nodes";

export async function getFileTarget(userId: string): Promise<{ kind: "node" | "blob"; nodeId?: string; label: string }> {
  const db = await ensureDb();
  const rows = await db.q("SELECT value FROM sg_settings WHERE user_id = ? AND key = 'files.node_id'", [userId]);
  const nodeId = rows[0] ? String(rows[0].value) : "";
  if (nodeId) {
    const nodes = await listNodes(userId);
    const node = nodes.find((n) => n.id === nodeId);
    if (node) return { kind: "node", nodeId, label: node.name };
  }
  return { kind: "blob", label: "Vercel Blob" };
}

export async function setFileTarget(userId: string, nodeId: string | null): Promise<void> {
  const db = await ensureDb();
  if (nodeId) {
    await db.exec(
      "INSERT INTO sg_settings (user_id, key, value) VALUES (?, 'files.node_id', ?) ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value",
      [userId, nodeId],
    );
  } else {
    await db.exec("DELETE FROM sg_settings WHERE user_id = ? AND key = 'files.node_id'", [userId]);
  }
}

export interface FileEntry {
  name: string;
  dir: boolean;
  size: number;
}

export async function listFiles(userId: string, path = "/"): Promise<{ target: string; entries: FileEntry[] }> {
  const target = await getFileTarget(userId);
  if (target.kind === "node" && target.nodeId) {
    const res = await nodeCall<{ entries: FileEntry[] }>(userId, target.nodeId, "/fs/list", { path });
    if (!res.ok) throw new Error(res.error ?? "node fs/list failed");
    return { target: target.label, entries: res.data?.entries ?? [] };
  }
  const { list } = await import("@vercel/blob");
  const blobs = await list({ prefix: `${userId}/`, limit: 500 });
  return {
    target: target.label,
    entries: blobs.blobs.map((b) => ({
      name: b.pathname.slice(userId.length + 1),
      dir: false,
      size: b.size,
    })),
  };
}

export async function readFile(userId: string, path: string, maxBytes = 2_000_000): Promise<{ target: string; content: string; b64: boolean; truncated: boolean }> {
  const target = await getFileTarget(userId);
  if (target.kind === "node" && target.nodeId) {
    const res = await nodeCall<{ content: string; b64: boolean; truncated: boolean }>(userId, target.nodeId, "/fs/read", { path, maxBytes });
    if (!res.ok) throw new Error(res.error ?? "node fs/read failed");
    return { target: target.label, ...(res.data as { content: string; b64: boolean; truncated: boolean }) };
  }
  const { head } = await import("@vercel/blob");
  const meta = await head(`${userId}/${path.replace(/^\//, "")}`);
  const res = await fetch(meta.url);
  const buf = Buffer.from(await res.arrayBuffer());
  const truncated = buf.length > maxBytes;
  const sliced = truncated ? buf.subarray(0, maxBytes) : buf;
  const isText = sliced.subarray(0, 2000).every((b) => b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127) || b >= 160);
  return {
    target: target.label,
    content: isText ? sliced.toString("utf8") : sliced.toString("base64"),
    b64: !isText,
    truncated,
  };
}

export async function writeFile(userId: string, path: string, contentB64: string): Promise<{ target: string; bytes: number }> {
  const target = await getFileTarget(userId);
  const buf = Buffer.from(contentB64, "base64");
  if (target.kind === "node" && target.nodeId) {
    const res = await nodeCall<{ bytes: number }>(userId, target.nodeId, "/fs/write", { path, b64: contentB64 }, 60_000);
    if (!res.ok) throw new Error(res.error ?? "node fs/write failed");
    return { target: target.label, bytes: res.data?.bytes ?? buf.length };
  }
  const { put } = await import("@vercel/blob");
  await put(`${userId}/${path.replace(/^\//, "")}`, buf, { access: "public", addRandomSuffix: false });
  return { target: target.label, bytes: buf.length };
}

export async function deleteFile(userId: string, path: string): Promise<{ target: string }> {
  const target = await getFileTarget(userId);
  if (target.kind === "node" && target.nodeId) {
    const res = await nodeCall(userId, target.nodeId, "/fs/delete", { path });
    if (!res.ok) throw new Error(res.error ?? "node fs/delete failed");
    return { target: target.label };
  }
  const { del } = await import("@vercel/blob");
  await del(`${userId}/${path.replace(/^\//, "")}`);
  return { target: target.label };
}
