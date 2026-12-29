import { ensureDb } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { jsonResponse, handleRoute, readJsonBody, errorResponse } from "@/lib/http";
import { ulid } from "@/lib/ids";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const db = await ensureDb();
    const agents = await db.q("SELECT * FROM sg_agents WHERE user_id = ? ORDER BY ord, created_at", [user.id]);
    const lastMsg = await db.q("SELECT agent_id, MAX(created_at) as last_at FROM sg_messages GROUP BY agent_id");
    const lastByAgent = new Map(lastMsg.map((r) => [String(r.agent_id), Number(r.last_at)]));
    return jsonResponse({
      agents: agents.map((a) => ({
        id: String(a.id),
        name: String(a.name),
        job: String(a.job),
        section: String(a.section),
        is_primary: Number(a.is_primary) === 1,
        last_message_at: lastByAgent.get(String(a.id)) ?? 0,
      })),
    });
  });
}

export async function POST(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const body = await readJsonBody<{ name?: string; job?: string; section?: string }>(request);
    const name = String(body.name ?? "").trim();
    if (!name || name.length > 60) return errorResponse("agent needs a name (max 60 chars)");
    const db = await ensureDb();
    const id = ulid();
    await db.exec(
      "INSERT INTO sg_agents (id, user_id, name, job, section, is_primary, ord, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)",
      [id, user.id, name, String(body.job ?? "").slice(0, 500), body.section === "hidden" ? "hidden" : "main", Date.now(), Date.now()],
    );
    return jsonResponse({ agent: { id, name, job: String(body.job ?? ""), section: body.section ?? "main", is_primary: false } }, 201);
  });
}
