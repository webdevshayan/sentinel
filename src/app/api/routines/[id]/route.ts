import { requireUser } from "@/lib/auth";
import { handleRoute, jsonResponse, HttpError } from "@/lib/http";
import { toggleRoutine, deleteRoutine, listRoutines } from "@/lib/routines";
import { ensureDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const { id } = await ctx.params;
    const body = (await request.json().catch(() => ({}))) as { enabled?: boolean };
    await toggleRoutine(user.id, id, body.enabled !== false);
    return jsonResponse({ ok: true });
  });
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const { id } = await ctx.params;
    await deleteRoutine(user.id, id);
    return jsonResponse({ ok: true });
  });
}

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const { id } = await ctx.params;
    const routines = await listRoutines(user.id);
    const routine = routines.find((r) => r.id === id);
    if (!routine) throw new HttpError(404, "routine not found");
    const db = await ensureDb();
    const rows = await db.q("SELECT url FROM sg_routines WHERE id = ?", [id]);
    void rows;
    return jsonResponse({ routine, webhookPath: routine.webhook_token ? `/api/hooks/${routine.webhook_token}` : null });
  });
}
