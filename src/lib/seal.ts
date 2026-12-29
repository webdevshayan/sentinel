// Sentinel sealing — AES-256-GCM for every secret-class value at rest.
// Key derived from SENTINEL_SEAL_KEY (or SENTINEL_SECRET) — never stored.

import crypto from "node:crypto";

function sealKeyBytes(): Buffer {
  const secret = process.env.SENTINEL_SEAL_KEY || process.env.SENTINEL_SECRET || "sentinel-dev-seal";
  return crypto.scryptSync(secret, "sentinel-seal", 32);
}

export function sealText(text: string): { s: string; iv: string; tag: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", sealKeyBytes(), iv);
  const s = Buffer.concat([cipher.update(String(text), "utf8"), cipher.final()]);
  return { s: s.toString("base64"), iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
}

export function openText(obj: { s: string; iv: string; tag: string }): string | null {
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", sealKeyBytes(), Buffer.from(obj.iv, "base64"));
    decipher.setAuthTag(Buffer.from(obj.tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(obj.s, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function isSealed(v: unknown): v is { s: string; iv: string; tag: string } {
  return Boolean(v && typeof v === "object" && typeof (v as any).s === "string" && typeof (v as any).iv === "string" && typeof (v as any).tag === "string");
}

export function uid(prefix = ""): string {
  return `${prefix}${Date.now().toString(36)}-${crypto.randomBytes(4).toString("hex")}`;
}
