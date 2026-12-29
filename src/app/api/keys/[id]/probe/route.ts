import { requireUser } from "@/lib/auth";
import { handleRoute, jsonResponse, errorResponse, HttpError } from "@/lib/http";
import { ensureDb } from "@/lib/db";
import { probeKey, markSuccess, markFailure, revealKey } from "@/lib/keypool";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const { id } = await ctx.params;
    const db = await ensureDb();
    const rows = await db.q(
      "SELECT k.*, p.base_url FROM sg_provider_keys k JOIN sg_ai_providers p ON p.id = k.provider_id WHERE k.id = ? AND k.user_id = ?",
      [id, user.id],
    );
    const row = rows[0];
    if (!row) throw new HttpError(404, "key not found");
    const apiKey = await revealKey(user.id, id);
    const probe = await probeKey(String(row.base_url), apiKey);
    if (probe.ok) await markSuccess(id);
    else await markFailure(id, probe.status === 429 ? 429 : probe.status === 0 ? 500 : probe.status, probe.message);
    await audit(user.id, "user", "key.probe", id, { ok: probe.ok });
    return jsonResponse({ ok: probe.ok, status: probe.status, message: probe.message });
  });
}
