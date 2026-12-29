// ULID-ish: 10-char time prefix (Crockford base32) + 16-char randomness.
// Sortable, unique, safe in every SQL dialect we target.
const ENC = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function ulid(now: number = Date.now()): string {
  let out = "";
  let t = now;
  for (let i = 0; i < 10; i++) {
    out = ENC[t % 32] + out;
    t = Math.floor(t / 32);
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  for (let i = 0; i < 16; i++) out += ENC[bytes[i]! % 32];
  return out;
}

export function token(bytes = 24): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  let s = "";
  for (const x of b) s += ENC[x % 32];
  return s.toLowerCase();
}
