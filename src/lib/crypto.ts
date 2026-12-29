// Sealing (AES-256-GCM) for anything sensitive at rest: AI keys, browser keys,
// node agent secrets, vault items, connector tokens. Password hashing (scrypt)
// and HMAC session signing live here too.
import { createCipheriv, createDecipheriv, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const DEV_FALLBACK = "sentinel-dev-insecure-key-do-not-use-in-production";

function secretBase(): string {
  return process.env.SESSION_SECRET || process.env.ENCRYPTION_KEY || DEV_FALLBACK;
}

function encKey(): Buffer {
  return scryptSync(secretBase(), "sentinel-enc-v1", 32);
}

function macKey(): Buffer {
  return scryptSync(secretBase(), "sentinel-mac-v1", 32);
}

export function seal(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encKey(), iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString("base64url")}.${enc.toString("base64url")}.${tag.toString("base64url")}`;
}

export function open(sealed: string): string {
  const [v, ivB, dataB, tagB] = sealed.split(".");
  if (v !== "v1" || !ivB || !dataB || !tagB) throw new Error("bad sealed blob");
  const decipher = createDecipheriv("aes-256-gcm", encKey(), Buffer.from(ivB, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(dataB, "base64url")), decipher.final()]).toString("utf8");
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `s1.${salt.toString("base64url")}.${hash.toString("base64url")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [v, saltB, hashB] = stored.split(".");
  if (v !== "s1" || !saltB || !hashB) return false;
  const expected = Buffer.from(hashB, "base64url");
  const actual = scryptSync(password, Buffer.from(saltB, "base64url"), expected.length, { N: 16384, r: 8, p: 1 });
  return timingSafeEqual(expected, actual);
}

export function signSession(userId: string, ttlMs: number): string {
  const exp = Date.now() + ttlMs;
  const body = `${userId}.${exp}`;
  const sig = createHmac("sha256", macKey()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifySession(cookieValue: string): string | null {
  const parts = cookieValue.split(".");
  if (parts.length !== 3) return null;
  const [userId, exp, sig] = parts as [string, string, string];
  const body = `${userId}.${exp}`;
  const expected = createHmac("sha256", macKey()).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (Number(exp) < Date.now()) return null;
  return userId;
}

export function constantTimeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}
