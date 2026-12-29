// AI provider registry — any OpenAI-compatible endpoint. Users add many
// providers (Grok, OpenRouter, OpenAI, a self-hosted vLLM…) and many keys per
// provider; the pool picks instantly (see keypool.ts).
import { ensureDb } from "@/lib/db";
import { ulid } from "@/lib/ids";

export interface AiProvider {
  id: string;
  name: string;
  base_url: string;
  model: string;
  keys: number;
}

export async function listAiProviders(userId: string): Promise<AiProvider[]> {
  const db = await ensureDb();
  const rows = await db.q("SELECT * FROM sg_ai_providers WHERE user_id = ? ORDER BY created_at", [userId]);
  const counts = await db.q("SELECT provider_id, COUNT(*) as n FROM sg_provider_keys GROUP BY provider_id");
  const byId = new Map(counts.map((r) => [String(r.provider_id), Number(r.n)]));
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    base_url: String(r.base_url),
    model: String(r.model),
    keys: byId.get(String(r.id)) ?? 0,
  }));
}

export async function addAiProvider(userId: string, name: string, baseUrl: string, model: string): Promise<AiProvider> {
  const db = await ensureDb();
  const id = ulid();
  await db.exec(
    "INSERT INTO sg_ai_providers (id, user_id, name, base_url, model, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [id, userId, name, baseUrl.replace(/\/$/, ""), model, Date.now()],
  );
  return { id, name, base_url: baseUrl, model, keys: 0 };
}

export async function deleteAiProvider(userId: string, id: string): Promise<void> {
  const db = await ensureDb();
  await db.exec("DELETE FROM sg_ai_providers WHERE id = ? AND user_id = ?", [id, userId]);
  await db.exec("DELETE FROM sg_provider_keys WHERE provider_id = ? AND user_id = ?", [id, userId]);
}
