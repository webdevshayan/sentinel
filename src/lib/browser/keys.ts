// Browser provider key pools — same health/cooling pattern as the LLM layer.
// Keys come from env pools (comma-separated) and the browser_keys table (sealed).
// Rotation: cooling keys are skipped; failures mark cooldowns; when a provider's
// whole pool is cooling, the next configured provider takes over.
// NOTE: multiple KEYS per provider account is the supported pattern everywhere;
// multiple ACCOUNTS to dodge limits is against most providers' ToS — rotate
// providers, not accounts.

import { q, run } from "@/db";
import { sealText, openText, uid } from "@/lib/seal";

export type BrowserProvider = "hyperbrowser" | "browserbase" | "steel" | "browserless" | "box";

const cooling = new Map<string, { until: number; error: string }>();
const hkey = (p: string, k: string) => `${p}:${k.slice(-6)}`;

export function cool(provider: string, key: string, status: number, error: string, retryAfter?: string | null) {
  const secs = retryAfter ? Math.min(Number(retryAfter) * 1000 || 60000, 3600000) : status === 401 || status === 403 ? 24 * 3600000 : status === 402 ? 3600000 : status === 429 ? 60000 : 30000;
  cooling.set(hkey(provider, key), { until: Date.now() + secs, error: `${status}: ${error.slice(0, 160)}` });
}

export function isCool(provider: string, key: string) {
  const c = cooling.get(hkey(provider, key));
  return Boolean(c && c.until > Date.now());
}

function envKeys(provider: BrowserProvider): string[] {
  const map: Record<BrowserProvider, string> = {
    hyperbrowser: "HYPERBROWSER_API_KEYS",
    browserbase: "BROWSERBASE_API_KEYS",
    steel: "STEEL_API_KEYS",
    browserless: "BROWSERLESS_URLS", // each entry is a full ws:// URL (self-hosted or cloud)
    box: "BOX_URL", // the user's own machine — always available if set
  };
  return [...new Set((process.env[map[provider]] || "").split(",").map((s) => s.trim()).filter(Boolean))];
}

export function configuredProviders(): BrowserProvider[] {
  const order: BrowserProvider[] = ["hyperbrowser", "browserbase", "steel", "browserless", "box"];
  const preferred = (process.env.SENTINEL_BROWSER_DEFAULT || "").split(",").map((s) => s.trim()) as BrowserProvider[];
  const configured = order.filter((p) => envKeys(p).length > 0);
  const rest = configured.filter((p) => !preferred.includes(p));
  return [...preferred.filter((p) => configured.includes(p)), ...rest];
}

export async function keyPool(provider: BrowserProvider): Promise<string[]> {
  const env = envKeys(provider).filter((k) => !isCool(provider, k));
  try {
    const rows = await q<{ id: string; s: string; iv: string; tag: string; cool_until: number }>(
      `SELECT id, s, iv, tag, cool_until FROM browser_keys WHERE provider=? ORDER BY created_at`,
      [provider]
    );
    const dbKeys = rows
      .filter((r) => !r.cool_until || r.cool_until <= Date.now())
      .map((r) => openText({ s: r.s, iv: r.iv, tag: r.tag }))
      .filter((k): k is string => Boolean(k) && !isCool(provider, k!));
    return [...new Set([...env, ...dbKeys])];
  } catch {
    return env;
  }
}

export async function addBrowserKey(provider: string, key: string) {
  const sealed = sealText(key);
  const id = uid("bk-");
  await run(`INSERT INTO browser_keys (id, provider, sealed, iv, tag, created_at) VALUES (?,?,?,?,?,?)`, [
    id, provider, sealed.s, sealed.iv, sealed.tag, Date.now(),
  ]);
  return { id, provider };
}

export function browserStatus() {
  const providers = configuredProviders();
  return providers.map((p) => ({
    provider: p,
    keys: envKeys(p).length,
    cooling: envKeys(p).filter((k) => isCool(p, k)).length,
  }));
}
