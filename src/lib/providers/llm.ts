// Sentinel LLM layer — multi-provider, multi-key, ZERO-DELAY selection.
//
// The naive approach (try key1, on failure try key2, ...) makes the first
// successful call pay for every dead key before it. Sentinel never does that:
//
//  1. HEALTH MAP  — every (provider, key) has a state: healthy | cooling(until).
//     429/quota marks cool for Retry-After (or 60s), 402 marks 1h, 401/403
//     marks 24h (a bad key basically retires), 5xx marks 30s.
//  2. PARALLEL RACE — up to maxParallel healthy candidates across ALL
//     providers start SIMULTANEOUSLY; the first success wins and the losers
//     are aborted. A dead key costs zero latency because its rival is already
//     answering in the same instant.
//  3. REPLENISH    — if the whole batch dies, the next healthy batch races
//     immediately. Only when every key is cooling do we fail — honestly.

import { sealText, openText, isSealed, uid } from "@/lib/seal";
import { q, run } from "@/db";

export type ChatMessage = { role: "system" | "user" | "assistant" | "tool"; content: string; tool_calls?: any[]; tool_call_id?: string };
export type Provider = "openai" | "grok" | "openrouter" | "gemini" | "anthropic";

const PROVIDERS: Record<Provider, { baseUrl: string; defaultModel: string; headers: (key: string) => Record<string, string> }> = {
  openai: { baseUrl: "https://api.openai.com/v1", defaultModel: "gpt-4o-mini", headers: (k) => ({ authorization: `Bearer ${k}` }) },
  grok: { baseUrl: "https://api.grok.com/v1", defaultModel: "grok-3-mini", headers: (k) => ({ authorization: `Bearer ${k}` }) },
  openrouter: {
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o-mini",
    headers: (k) => ({ authorization: `Bearer ${k}`, "HTTP-Referer": "https://github.com/webdevshayan/sentinel", "X-Title": "Sentinel" }),
  },
  gemini: { baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", defaultModel: "gemini-2.0-flash", headers: (k) => ({ authorization: `Bearer ${k}` }) },
  anthropic: { baseUrl: "https://api.anthropic.com/v1", defaultModel: "claude-3-5-haiku-latest", headers: (k) => ({ authorization: `Bearer ${k}`, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" }) },
};

// in-memory health map (per warm instance; DB rows below add persistence for UI keys)
const cooling = new Map<string, { until: number; error: string }>();
const healthKey = (p: string, k: string) => `${p}:${k.slice(-6)}`;

function coolFor(status: number, retryAfter?: string | null): number {
  if (retryAfter) return Math.min(Number(retryAfter) * 1000 || 60000, 3600000);
  if (status === 401 || status === 403) return 24 * 3600000; // bad key — retire for the day
  if (status === 402) return 3600000; // quota/billing — an hour
  if (status === 429) return 60000;
  return 30000; // 5xx and friends
}

function markCool(p: string, k: string, status: number, error: string, retryAfter?: string | null) {
  const until = Date.now() + coolFor(status, retryAfter);
  cooling.set(healthKey(p, k), { until, error: `${status}: ${error.slice(0, 160)}` });
}

function isCool(p: string, k: string): boolean {
  const c = cooling.get(healthKey(p, k));
  return Boolean(c && c.until > Date.now());
}

// ---- candidate gathering (env pools + DB-registered keys) ----
type Candidate = { provider: Provider; key: string; baseUrl: string; model: string };

function envKeys(p: Provider): string[] {
  const raw = process.env[`${p.toUpperCase()}_API_KEYS`] || process.env[`${p.toUpperCase()}_API_KEY`] || "";
  return [...new Set(raw.split(",").map((s) => s.trim()).filter(Boolean))];
}

export async function candidates(): Promise<Candidate[]> {
  const out: Candidate[] = [];
  const providers = Object.keys(PROVIDERS) as Provider[];
  for (const p of providers) {
    const model = process.env[`SENTINEL_MODEL_${p.toUpperCase()}`] || process.env.SENTINEL_MODEL || PROVIDERS[p].defaultModel;
    const base = process.env[`SENTINEL_BASE_URL_${p.toUpperCase()}`] || PROVIDERS[p].baseUrl;
    for (const key of envKeys(p)) {
      if (!isCool(p, key)) out.push({ provider: p, key, baseUrl: base, model });
    }
  }
  // DB-registered keys (added via /api/keys) — sealed at rest
  try {
    const rows = await q<{ id: string; provider: string; s: string; iv: string; tag: string; cool_until: number }>(
      `SELECT id, provider, s, iv, tag, cool_until FROM provider_keys ORDER BY created_at`
    );
    for (const r of rows) {
      const p = r.provider as Provider;
      if (!PROVIDERS[p]) continue;
      if (r.cool_until && r.cool_until > Date.now()) continue;
      const key = openText({ s: r.s, iv: r.iv, tag: r.tag });
      if (!key || isCool(p, key)) continue;
      const model = process.env[`SENTINEL_MODEL_${p.toUpperCase()}`] || process.env.SENTINEL_MODEL || PROVIDERS[p].defaultModel;
      out.push({ provider: p, key, baseUrl: PROVIDERS[p].baseUrl, model });
    }
  } catch {
    /* db not ready — env pools still work */
  }
  return out;
}

export function providerStatus() {
  const rows: { provider: string; keys: number; cooling: number }[] = [];
  for (const p of Object.keys(PROVIDERS) as Provider[]) {
    const env = envKeys(p);
    const coolingEnv = env.filter((k) => isCool(p, k)).length;
    rows.push({ provider: p, keys: env.length, cooling: coolingEnv });
  }
  return { providers: rows, coolingMem: [...cooling.entries()].filter(([, v]) => v.until > Date.now()).map(([k, v]) => ({ key: k, until: v.until, error: v.error })) };
}

// ---- the actual call (OpenAI-compatible shape for every provider) ----
async function callOne(c: Candidate, messages: ChatMessage[], tools?: any[], timeoutMs = 60000): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const body: Record<string, unknown> = { model: c.model, max_tokens: 1024, messages };
    if (tools?.length) body.tools = tools;
    const res = await fetch(`${c.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...PROVIDERS[c.provider].headers(c.key) },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const text = (await res.text()).slice(0, 400);
      const retryAfter = res.headers.get("retry-after");
      markCool(c.provider, c.key, res.status, text, retryAfter);
      const err = new Error(`${c.provider} ${res.status}: ${text}`) as Error & { status: number };
      (err as any).status = res.status;
      throw err;
    }
    const json = await res.json();
    return json?.choices?.[0]?.message ?? { content: "" };
  } finally {
    clearTimeout(timer);
  }
}

// ---- the race ----
export async function chat(brain: unknown, messages: ChatMessage[], tools?: any[], opts?: { maxParallel?: number; timeoutMs?: number }): Promise<any> {
  const maxParallel = opts?.maxParallel ?? 3;
  let pool = await candidates();
  if (!pool.length) throw new Error("no healthy provider keys — add keys via /api/keys or env pools (OPENAI_API_KEYS, GROK_API_KEYS, ...)");

  while (pool.length) {
    const batch = pool.slice(0, maxParallel);
    const controllers = batch.map(() => new AbortController());
    const attempts = batch.map((c, i) =>
      (async () => {
        try {
          const msg = await callOne(c, messages, tools, opts?.timeoutMs);
          return { ok: true as const, msg, winner: c };
        } catch (e: any) {
          if (e?.name === "AbortError" && !controllers[i].signal.aborted) {
            markCool(c.provider, c.key, 598, "timeout");
          }
          return { ok: false as const, error: e };
        }
      })()
    );
    let winner: { msg: any; winner: Candidate } | null = null;
    let firstError: any = null;
    await new Promise<void>((resolve) => {
      let settled = 0;
      attempts.forEach((p, i) =>
        p.then((r) => {
          settled++;
          if (r.ok && !winner) {
            winner = { msg: r.msg, winner: r.winner };
            controllers.forEach((c, j) => j !== i && c.abort()); // losers die instantly
          }
          if (!r.ok && !firstError) firstError = r.error;
          if (winner || settled === attempts.length) resolve();
        })
      );
    });
    if (winner) return (winner as { msg: any }).msg;
    pool = pool.slice(batch.length);
    const stillHealthy = await candidates();
    pool = pool.filter((c) => stillHealthy.some((h) => h.provider === c.provider && h.key === c.key));
    if (firstError && !pool.length) throw firstError;
  }
  throw new Error("all provider keys are cooling or failed — nothing raced");
}

// ---- key management (DB-registered keys, sealed at rest) ----
export async function addKey(provider: string, key: string) {
  if (!(provider in PROVIDERS)) throw new Error(`unknown provider "${provider}" — known: ${Object.keys(PROVIDERS).join(", ")}`);
  const sealed = sealText(key);
  const id = uid("pk-");
  await run(`INSERT INTO provider_keys (id, provider, sealed, iv, tag, status, created_at) VALUES (?,?,?,?,?,'healthy',?)`, [
    id, provider, sealed.s, sealed.iv, sealed.tag, Date.now(),
  ]);
  return { id, provider };
}

export async function listKeys() {
  const rows = await q<{ id: string; provider: string; status: string; cool_until: number; last_error: string }>(
    `SELECT id, provider, status, cool_until, last_error FROM provider_keys ORDER BY created_at`
  );
  return rows.map((r) => ({ ...r, keyHint: "•••" + "sealed" }));
}
