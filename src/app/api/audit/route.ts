import { requireUser } from "@/lib/auth";
import { handleRoute, jsonResponse } from "@/lib/http";
import { ensureDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const db = await ensureDb();
    const rows = await db.q("SELECT id, actor, action, target, meta, at FROM sg_audit WHERE user_id = ? ORDER BY at DESC LIMIT 200", [user.id]);
    return jsonResponse({
      events: rows.map((r) => ({
        id: String(r.id),
        actor: String(r.actor),
        action: String(r.action),
        target: String(r.target ?? ""),
        meta: String(r.meta ?? "{}"),
        at: Number(r.at),
      })),
    });
  });
}
