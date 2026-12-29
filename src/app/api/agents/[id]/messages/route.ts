import { ensureDb } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handleRoute, jsonResponse } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const { id } = await ctx.params;
    const url = new URL(request.url);
    const after = Number(url.searchParams.get("after") ?? 0);
    const db = await ensureDb();
    const rows = await db.q(
      "SELECT id, role, content, cards, created_at FROM sg_messages WHERE user_id = ? AND agent_id = ? AND created_at > ? ORDER BY created_at LIMIT 200",
      [user.id, id, after],
    );
    return jsonResponse({
      messages: rows.map((r) => ({
        id: String(r.id),
        role: String(r.role),
        content: String(r.content),
        cards: JSON.parse(String(r.cards || "[]")),
        created_at: Number(r.created_at),
      })),
    });
  });
}
