import { ensureDb } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handleRoute, readJsonBody, errorResponse, jsonResponse, HttpError } from "@/lib/http";
import { runTurn, saveMessage, loadHistory, type Card } from "@/lib/agent";
import { rateLimit } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const { id } = await ctx.params;
    if (!rateLimit(`chat:${user.id}`, 20, 60_000)) return errorResponse("slow down — 20 messages per minute", 429);
    const body = await readJsonBody<{ message?: string }>(request);
    const message = String(body.message ?? "").trim();
    if (!message) return errorResponse("message is required");
    if (message.length > 16_000) return errorResponse("message too long");

    const db = await ensureDb();
    const agentRows = await db.q("SELECT * FROM sg_agents WHERE id = ? AND user_id = ?", [id, user.id]);
    const agentRow = agentRows[0];
    if (!agentRow) throw new HttpError(404, "agent not found");

    await saveMessage(user.id, id, "user", message);
    const history = await loadHistory(user.id, id);
    history.pop(); // history now contains the just-saved user message; runTurn appends it again

    const turn = await runTurn(
      {
        id: String(agentRow.id),
        user_id: user.id,
        name: String(agentRow.name),
        job: String(agentRow.job),
        is_primary: Number(agentRow.is_primary) === 1 ? 1 : 0,
      },
      user.id,
      history,
      message,
    );
    await saveMessage(user.id, id, "agent", turn.reply, turn.cards as unknown as Card[]);
    return jsonResponse({
      reply: turn.reply,
      cards: turn.cards,
      pendingApprovals: turn.pendingApprovalIds,
      usage: turn.usage,
      ms: turn.ms,
    });
  });
}
