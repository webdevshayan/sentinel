// LLM caller over the key pool. One logical call; instant same-request
// failover across healthy keys so a exhausted key never adds user-visible
// latency beyond the single failing attempt.
import { ensureDb } from "@/lib/db";
import { pickKey, markFailure, markSuccess, touchUsed, listProviderKeys, revealKey, type PoolKey } from "@/lib/keypool";
import { open } from "@/lib/crypto";

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: unknown[];
  tool_call_id?: string;
  name?: string;
}

export interface Tool {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface ChatResult {
  content: string;
  tool_calls: { id: string; name: string; arguments: string }[];
  usage: { tokens_in: number; tokens_out: number };
  ms: number;
  key_id: string;
  provider_id: string;
  model: string;
}

interface ProviderRow {
  id: string;
  name: string;
  base_url: string;
  model: string;
}

async function providerRow(userId: string, providerId?: string): Promise<ProviderRow> {
  const db = await ensureDb();
  const rows = providerId
    ? await db.q("SELECT * FROM sg_ai_providers WHERE id = ? AND user_id = ?", [providerId, userId])
    : await db.q(
        "SELECT p.* FROM sg_ai_providers p WHERE p.user_id = ? ORDER BY p.created_at LIMIT 1",
        [userId],
      );
  const row = rows[0];
  if (!row) {
    const { HttpError } = await import("@/lib/http");
    throw new HttpError(400, "no AI provider configured — add a provider and at least one key in AI keys");
  }
  return { id: String(row.id), name: String(row.name), base_url: String(row.base_url), model: String(row.model) };
}

async function chatOnce(
  baseUrl: string,
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  tools: Tool[],
  reasoningEffort: string,
  timeoutMs: number,
): Promise<Response> {
  const body: Record<string, unknown> = { model, messages, temperature: 0.7 };
  if (tools.length > 0) body.tools = tools;
  if (reasoningEffort) body.reasoning_effort = reasoningEffort;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function chat(
  userId: string,
  messages: ChatMessage[],
  opts: { providerId?: string; tools?: Tool[]; reasoningEffort?: string; timeoutMs?: number; maxFailover?: number } = {},
): Promise<ChatResult> {
  const provider = await providerRow(userId, opts.providerId);
  const keys = await listProviderKeys(userId, provider.id);
  const maxFailover = opts.maxFailover ?? 4;
  const started = Date.now();
  let lastError = "no keys";

  const ordered: (PoolKey & { key_enc: string })[] = [];
  const pool = [...keys].filter((k) => k.status === "healthy");
  pool.sort((a, b) => a.last_used_at - b.last_used_at);
  ordered.push(...pool);

  if (ordered.length === 0) {
    throw new Error(
      "no healthy AI keys right now. The tick probe re-enables recovered keys out-of-band; add a second key/provider so one exhausted account never blocks you.",
    );
  }

  for (const candidate of ordered.slice(0, Math.max(1, maxFailover))) {
    const apiKey = open(candidate.key_enc);
    touchUsed(candidate.id);
    let res: Response;
    try {
      res = await chatOnce(
        provider.base_url,
        apiKey,
        provider.model,
        messages,
        opts.tools ?? [],
        opts.reasoningEffort ?? "medium",
        opts.timeoutMs ?? 120_000,
      );
    } catch (err) {
      lastError = err instanceof Error ? err.message : "network error";
      await markFailure(candidate.id, 0, lastError);
      continue;
    }
    if (!res.ok) {
      const text = (await res.text().catch(() => "")) || res.statusText;
      lastError = `${res.status}: ${text.slice(0, 300)}`;
      await markFailure(candidate.id, res.status, lastError);
      continue; // failover inside the same logical request
    }
    const json = (await res.json()) as {
      choices?: { message?: { content?: string; tool_calls?: { id: string; function: { name: string; arguments: string } }[] } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    await markSuccess(candidate.id);
    const msg = json.choices?.[0]?.message;
    return {
      content: msg?.content ?? "",
      tool_calls: (msg?.tool_calls ?? []).map((tc) => ({ id: tc.id, name: tc.function.name, arguments: tc.function.arguments })),
      usage: { tokens_in: json.usage?.prompt_tokens ?? 0, tokens_out: json.usage?.completion_tokens ?? 0 },
      ms: Date.now() - started,
      key_id: candidate.id,
      provider_id: provider.id,
      model: provider.model,
    };
  }
  throw new Error(`all keys failed (${lastError}). The pool marked each failure and will probe them in the background.`);
}

export async function recordUsage(
  userId: string,
  providerId: string,
  keyId: string,
  tokensIn: number,
  tokensOut: number,
  ms: number,
): Promise<void> {
  const db = await ensureDb();
  const { ulid } = await import("@/lib/ids");
  await db.exec(
    "INSERT INTO sg_usage (id, user_id, provider_id, key_id, tokens_in, tokens_out, ms, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [ulid(), userId, providerId, keyId, tokensIn, tokensOut, ms, Date.now()],
  );
}
