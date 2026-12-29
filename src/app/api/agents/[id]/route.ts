import { ensureDb } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { jsonResponse, handleRoute, readJsonBody, HttpError } from "@/lib/http";
import { forgetAgent } from "@/lib/memory";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

async function ownAgent(userId: string, agentId: string): Promise<Record<string, unknown>> {
  const db = await ensureDb();
  const rows = await db.q("SELECT * FROM sg_agents WHERE id = ? AND user_id = ?", [agentId, userId]);
  const row = rows[0];
  if (!row) throw new HttpError(404, "agent not found");
  return row;
}

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const { id } = await ctx.params;
    const row = await ownAgent(user.id, id);
    return jsonResponse({
      agent: {
        id: String(row.id),
        name: String(row.name),
        job: String(row.job),
        section: String(row.section),
        is_primary: Number(row.is_primary) === 1,
      },
    });
  });
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const { id } = await ctx.params;
    await ownAgent(user.id, id);
    const body = await readJsonBody<{ name?: string; job?: string; section?: string }>(request);
    const db = await ensureDb();
    if (body.name !== undefined) await db.exec("UPDATE sg_agents SET name = ? WHERE id = ?", [String(body.name).slice(0, 60), id]);
    if (body.job !== undefined) await db.exec("UPDATE sg_agents SET job = ? WHERE id = ?", [String(body.job).slice(0, 500), id]);
    if (body.section !== undefined) await db.exec("UPDATE sg_agents SET section = ? WHERE id = ?", [body.section === "hidden" ? "hidden" : "main", id]);
    await audit(user.id, "user", "agent.update", id, {});
    return jsonResponse({ ok: true });
  });
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const { id } = await ctx.params;
    const row = await ownAgent(user.id, id);
    if (Number(row.is_primary) === 1) throw new HttpError(400, "the Primary agent cannot be deleted");
    const db = await ensureDb();
    await db.exec("DELETE FROM sg_agents WHERE id = ?", [id]);
    await forgetAgent(user.id, id);
    await db.exec("DELETE FROM sg_routines WHERE agent_id = ? AND user_id = ?", [id, user.id]);
    await audit(user.id, "user", "agent.delete", id, {});
    return jsonResponse({ ok: true });
  });
}
