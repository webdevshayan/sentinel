// Browser sessions — create a real browser on any configured provider with
// multi-key rotation, or drive the user's own box. Returns a CDP connect URL
// a Playwright/Puppeteer client can attach to, or a box-proxy handle.

import { keyPool, cool, configuredProviders, type BrowserProvider } from "./keys";

export type Session = {
  provider: BrowserProvider;
  key: string; // which pool entry served it (for release/cooling)
  sessionId?: string;
  connectUrl?: string; // CDP websocket for playwright/puppeteer
  computerActionEndpoint?: string; // hyperbrowser's native HTTP computer-use
  liveUrl?: string; // watch the session in a browser tab
  stop: () => Promise<void>;
};

const TIMEOUT = 20000;

async function fetchJson(url: string, init: RequestInit): Promise<{ status: number; json: any; retryAfter: string | null }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    let json: any = {};
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text.slice(0, 200) };
    }
    return { status: res.status, json, retryAfter: res.headers.get("retry-after") };
  } finally {
    clearTimeout(timer);
  }
}

const CREATORS: Record<Exclude<BrowserProvider, "browserless" | "box">, { url: string; headers: (k: string) => Record<string, string>; pick: (j: any) => Partial<Session> }> = {
  hyperbrowser: {
    url: "https://api.hyperbrowser.ai/api/session",
    headers: (k) => ({ "x-api-key": k, "content-type": "application/json" }),
    pick: (j) => ({ sessionId: j.id, connectUrl: j.wsEndpoint, computerActionEndpoint: j.computerActionEndpoint, liveUrl: j.liveUrl }),
  },
  browserbase: {
    url: "https://api.browserbase.com/v1/sessions",
    headers: (k) => ({ "X-BB-API-Key": k, "content-type": "application/json" }),
    pick: (j) => ({ sessionId: j.id, connectUrl: j.connectUrl }),
  },
  steel: {
    url: "https://api.steel.dev/v1/sessions",
    headers: (k) => ({ "steel-api-key": k, "content-type": "application/json" }),
    pick: (j) => ({ sessionId: j.id, connectUrl: j.websocketUrl, liveUrl: j.sessionViewerUrl }),
  },
};

async function createOnHosted(provider: Exclude<BrowserProvider, "browserless" | "box">, key: string): Promise<Session> {
  const spec = CREATORS[provider];
  const { status, json, retryAfter } = await fetchJson(spec.url, {
    method: "POST",
    headers: spec.headers(key),
    body: JSON.stringify({ timeout: 3600 }),
  });
  if (status === 201 || status === 200) {
    const picked = spec.pick(json);
    if (!picked.connectUrl && !picked.computerActionEndpoint) throw new Error(`${provider}: no connectUrl in response`);
    return {
      provider,
      key,
      ...picked,
      stop: async () => {
        try {
          if (provider === "steel" && picked.sessionId) {
            await fetch(`https://api.steel.dev/v1/sessions/${picked.sessionId}/release`, { method: "POST", headers: spec.headers(key) });
          } else if (provider === "browserbase" && picked.sessionId) {
            await fetch(`https://api.browserbase.com/v1/sessions/${picked.sessionId}`, { method: "DELETE", headers: spec.headers(key) });
          } // hyperbrowser sessions auto-close on their timeout
        } catch {}
      },
    };
  }
  cool(provider, key, status, JSON.stringify(json).slice(0, 200), retryAfter);
  throw new Error(`${provider} ${status}`);
}

// browserless: the "key" IS the full CDP URL (ws://host/chrome?token=...)
function connectBrowserless(url: string): Session {
  return { provider: "browserless", key: url, connectUrl: url, stop: async () => {} };
}

// box: drive the user's machine through the gork daemon's browser surface
function boxSession(url: string): Session {
  const base = url.replace(/\/+$/, "");
  const secret = process.env.BOX_SECRET || process.env.GORK_REMOTE_SECRET || process.env.SENTINEL_SECRET || "";
  return {
    provider: "box",
    key: url,
    stop: async () => {},
    // ops are proxied via opBox() in computer.ts; connectUrl is absent
  } as Session;
}

export async function createSession(preferred?: string): Promise<Session> {
  const order: BrowserProvider[] = preferred
    ? ([preferred as BrowserProvider, ...configuredProviders().filter((p) => p !== preferred)].filter(Boolean) as BrowserProvider[])
    : configuredProviders();
  const errors: string[] = [];

  for (const provider of order) {
    const pool = await keyPool(provider);
    for (const key of pool) {
      try {
        if (provider === "browserless") return connectBrowserless(key);
        if (provider === "box") return boxSession(key);
        return await createOnHosted(provider as any, key);
      } catch (e: any) {
        errors.push(`${provider}: ${String(e.message || e).slice(0, 120)}`);
      }
    }
  }
  throw new Error(`no browser provider available — tried: ${errors.join(" | ") || "none configured (set HYPERBROWSER_API_KEYS / BROWSERBASE_API_KEYS / STEEL_API_KEYS / BROWSERLESS_URLS / BOX_URL)"}`);
}

export { boxSession };
