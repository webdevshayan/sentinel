// The multi-provider / multi-key AI pool.
//
// Design contract (from the product spec): adding more keys/accounts must NEVER
// delay the first successful call. That rules out naive round-robin that walks
// dead keys. Instead this pool keeps a persistent health ledger per key and
// makes selection O(healthy keys) with no network probes on the hot path:
//
//   1. Out-of-band: the tick engine probes limited/error keys and flips them
//      back to healthy the moment they recover — recovery never happens inside
//      a user request.
//   2. Selection: filter to healthy keys (limited ones whose reset instant has
//      passed are flipped immediately — that is pure clock math, no request),
//      then pick the least-recently-used healthy key. First attempt goes to a
//      known-good key.
//   3. Same-request failover: if a call still fails with a rate/quota error,
//      the key is marked limited (with the provider's own reset hint when
//      available) and the NEXT healthy key serves the SAME request — the user
//      waits only for the one call that actually succeeded.
import { ensureDb, type Row } from "@/lib/db";
import { open, seal } from "@/lib/crypto";
import { ulid } from "@/lib/ids";

export interface PoolKey {
  id: string;
  provider_id: string;
  label: string;
  status: "healthy" | "limited" | "error" | "disabled";
  limited_until: number;
  last_used_at: number;
}

function rowToKey(row: Row): PoolKey & { key_enc: string } {
  return {
    id: String(row.id),
    provider_id: String(row.provider_id),
    label: String(row.label ?? ""),
    status: String(row.status) as PoolKey["status"],
    limited_until: Number(row.limited_until ?? 0),
    last_used_at: Number(row.last_used_at ?? 0),
    key_enc: String(row.key_enc),
  };
}

// Clock-math recovery: a key whose limited_until has passed is healthy again
// without any network call.
async function recoverExpired(keys: (PoolKey & { key_enc: string })[]): Promise<void> {
  const now = Date.now();
  const db = await ensureDb();
  for (const k of keys) {
    if (k.status === "limited" && k.limited_until <= now) {
      k.status = "healthy";
      await db.exec(
        "UPDATE sg_provider_keys SET status = 'healthy', limited_until = 0, last_error = '' WHERE id = ?",
        [k.id],
      );
    } else if (k.status === "error" && k.limited_until <= now) {
      k.status = "healthy";
      await db.exec(
        "UPDATE sg_provider_keys SET status = 'healthy', limited_until = 0 WHERE id = ?",
        [k.id],
      );
    }
  }
}

export function pickKey(candidates: (PoolKey & { key_enc: string })[]): PoolKey & { key_enc: string } {
  const usable = candidates.filter((k) => k.status === "healthy");
  if (usable.length === 0) {
    throw new Error(
      "no healthy API keys — every key is rate-limited, errored, or disabled. " +
        "Add another key or wait for the tick probe to re-enable recovery.",
    );
  }
  usable.sort((a, b) => a.last_used_at - b.last_used_at); // least-recently-used first
  return usable[0]!;
}

export async function listProviderKeys(userId: string, providerId: string): Promise<(PoolKey & { key_enc: string })[]> {
  const db = await ensureDb();
  const rows = await db.q(
    "SELECT * FROM sg_provider_keys WHERE user_id = ? AND provider_id = ? ORDER BY created_at",
    [userId, providerId],
  );
  const keys = rows.map(rowToKey);
  await recoverExpired(keys);
  return keys;
}

export async function addKey(userId: string, providerId: string, label: string, apiKey: string): Promise<PoolKey> {
  const db = await ensureDb();
  const id = ulid();
  await db.exec(
    "INSERT INTO sg_provider_keys (id, user_id, provider_id, label, key_enc, status, created_at) VALUES (?, ?, ?, ?, ?, 'healthy', ?)",
    [id, userId, providerId, label, seal(apiKey), Date.now()],
  );
  return { id, provider_id: providerId, label, status: "healthy", limited_until: 0, last_used_at: 0 };
}

export async function deleteKey(userId: string, keyId: string): Promise<void> {
  const db = await ensureDb();
  await db.exec("DELETE FROM sg_provider_keys WHERE id = ? AND user_id = ?", [keyId, userId]);
}

// Called on ANY failure. 429/quota → limited with the provider's reset hint;
// auth errors → disabled (a dead key never wins the lottery again); other
// errors → short error cooldown so one flaky failure doesn't strand a key.
export async function markFailure(keyId: string, status: number, message: string): Promise<void> {
  const db = await ensureDb();
  const now = Date.now();
  if (status === 429) {
    const limitedUntil = now + 10 * 60 * 1000; // conservative default reset; probe re-checks sooner
    await db.exec(
      "UPDATE sg_provider_keys SET status = 'limited', limited_until = ?, last_error = ?, failures = failures + 1 WHERE id = ?",
      [limitedUntil, message.slice(0, 500), keyId],
    );
  } else if (status === 401 || status === 403) {
    await db.exec(
      "UPDATE sg_provider_keys SET status = 'disabled', limited_until = 0, last_error = ?, failures = failures + 1 WHERE id = ?",
      [message.slice(0, 500), keyId],
    );
  } else {
    await db.exec(
      "UPDATE sg_provider_keys SET status = 'error', limited_until = ?, last_error = ?, failures = failures + 1 WHERE id = ?",
      [now + 60_000, message.slice(0, 500), keyId],
    );
  }
}

export async function markSuccess(keyId: string): Promise<void> {
  const db = await ensureDb();
  await db.exec(
    "UPDATE sg_provider_keys SET status = 'healthy', limited_until = 0, last_error = '', last_ok_at = ?, last_used_at = ?, successes = successes + 1 WHERE id = ?",
    [Date.now(), Date.now(), keyId],
  );
}

export async function touchUsed(keyId: string): Promise<void> {
  const db = await ensureDb();
  await db.exec("UPDATE sg_provider_keys SET last_used_at = ? WHERE id = ?", [Date.now(), keyId]);
}

export async function revealKey(userId: string, keyId: string): Promise<string> {
  const db = await ensureDb();
  const rows = await db.q("SELECT key_enc FROM sg_provider_keys WHERE id = ? AND user_id = ?", [keyId, userId]);
  const row = rows[0];
  if (!row) throw new Error("key not found");
  return open(String(row.key_enc));
}

// Out-of-band probe (tick engine): a minimal, cheap call that flips recovery
// before any user request needs it.
export async function probeKey(
  baseUrl: string,
  apiKey: string,
): Promise<{ ok: boolean; status: number; message: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/models`, {
      headers: { authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
    });
    return { ok: res.ok, status: res.status, message: res.ok ? "" : `probe ${res.status}` };
  } catch (err) {
    return { ok: false, status: 0, message: err instanceof Error ? err.message : "probe failed" };
  } finally {
    clearTimeout(timer);
  }
}
