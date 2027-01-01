// Sealing (AES-256-GCM) for anything sensitive at rest: AI keys, browser keys,
// node agent secrets, vault items, connector tokens. Password hashing (scrypt)
// and HMAC session signing live here too.
//
// FAIL-CLOSED: encryption and session signing refuse to run without a
// configured secret (SESSION_SECRET or ENCRYPTION_KEY). There is no public
// fallback for sealing new data — a fallback constant in this public repo
// would make every sealed secret readable and forgeable by anyone.
//
// LEGACY DECRYPT-ONLY: rows sealed before the fail-closed fix were encrypted
// under the old public dev fallback key. open() keeps a narrowly-scoped path
// to decrypt exactly those rows (and logs a loud warning each time) so a
// deployment can migrate to a configured key. The legacy key is NEVER used
// to seal new data; re-seal any row it opens (e.g. re-save the secret) and
// then remove this path.
import { createCipheriv, createDecipheriv, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { HttpError } from "@/lib/http";

const LEGACY_DEV_FALLBACK = "sentinel-dev-insecure-key-do-not-use-in-production"; // former public constant, decrypt-only

function secretBase(): string {
  const s = process.env.SESSION_SECRET || process.env.ENCRYPTION_KEY;
  if (!s) {
    // Fail closed with 503 so route handlers surface an honest
    // "not configured" instead of silently running on a public constant.
    throw new HttpError(
      503,
      "ENCRYPTION_KEY (or SESSION_SECRET) is not configured — refusing to run crypto without a secret. Set it in .env / the deployment env (openssl rand -hex 32)."
    );
  }
  return s;
}

function encKey(): Buffer {
  return scryptSync(secretBase(), "sentinel-enc-v1", 32);
}

function legacyEncKey(): Buffer {
  // Decrypt-only; see the LEGACY note above.
  return scryptSync(LEGACY_DEV_FALLBACK, "sentinel-enc-v1", 32);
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

function unsealWith(key: Buffer, ivB: string, dataB: string, tagB: string): string {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(dataB, "base64url")), decipher.final()]).toString("utf8");
}

export function open(sealed: string): string {
  const [v, ivB, dataB, tagB] = sealed.split(".");
  if (v !== "v1" || !ivB || !dataB || !tagB) throw new Error("bad sealed blob");
  let currentErr: unknown;
  try {
    return unsealWith(encKey(), ivB, dataB, tagB);
  } catch (err) {
    currentErr = err;
  }
  // LEGACY DECRYPT-ONLY path for rows sealed under the old public dev
  // fallback key before the fail-closed fix. Never used for new seals;
  // re-seal any row that reaches this branch and then delete the path.
  console.warn(
    "[sentinel] open() failed with the configured key; trying the LEGACY dev-fallback key (decrypt-only). Re-seal this row and remove the legacy path."
  );
  try {
    return unsealWith(legacyEncKey(), ivB, dataB, tagB);
  } catch {
    // Both keys failed: rethrow the original error (a 503 when unconfigured,
    // an auth failure when the key rotated) so callers see the real cause.
    throw currentErr;
  }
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
  let expected: string;
  try {
    expected = createHmac("sha256", macKey()).update(body).digest("base64url");
  } catch {
    // No secret configured: fail closed — every session is invalid (login
    // refuses with 503) rather than throwing inside page rendering.
    console.warn("[sentinel] session verification skipped: no signing secret configured");
    return null;
  }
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
