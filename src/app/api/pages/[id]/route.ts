import { requireUser } from "@/lib/auth";
import { handleRoute, readJsonBody, errorResponse, jsonResponse, HttpError } from "@/lib/http";
import { ensureDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const { id } = await ctx.params;
    const db = await ensureDb();
    const rows = await db.q("SELECT * FROM sg_pages WHERE id = ? AND user_id = ?", [id, user.id]);
    const page = rows[0];
    if (!page) throw new HttpError(404, "page not found");
    const comments = await db.q("SELECT * FROM sg_page_comments WHERE page_id = ? ORDER BY created_at", [id]);
    return jsonResponse({
      page: { id: String(page.id), title: String(page.title), content: String(page.content), updated_at: Number(page.updated_at) },
      comments: comments.map((c) => ({
        id: String(c.id),
        anchor: String(c.anchor),
        comment: String(c.comment),
        resolved: Number(c.resolved) === 1,
        agent_reply: String(c.agent_reply ?? ""),
      })),
    });
  });
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const { id } = await ctx.params;
    const body = await readJsonBody<{ content?: string }>(request);
    const db = await ensureDb();
    await db.exec("UPDATE sg_pages SET content = ?, updated_at = ? WHERE id = ? AND user_id = ?", [String(body.content ?? ""), Date.now(), id, user.id]);
    return jsonResponse({ ok: true });
  });
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const { id } = await ctx.params;
    const db = await ensureDb();
    await db.exec("DELETE FROM sg_pages WHERE id = ? AND user_id = ?", [id, user.id]);
    await db.exec("DELETE FROM sg_page_comments WHERE page_id = ?", [id]);
    return jsonResponse({ ok: true });
  });
}
