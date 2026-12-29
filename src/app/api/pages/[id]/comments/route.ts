// Page comments → agent edits. Users anchor a comment to any part of a page;
// batch-submit sends them all at once and the agent rewrites around each
// anchor. This is the collaborative-Pages loop from the spec.
import { requireUser } from "@/lib/auth";
import { handleRoute, readJsonBody, errorResponse, jsonResponse } from "@/lib/http";
import { ensureDb } from "@/lib/db";
import { ulid } from "@/lib/ids";
import { runTurn, saveMessage } from "@/lib/agent";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const { id } = await ctx.params;
    const db = await ensureDb();
    const rows = await db.q("SELECT * FROM sg_page_comments WHERE page_id = ? ORDER BY created_at", [id]);
    return jsonResponse({
      comments: rows.map((r) => ({
        id: String(r.id),
        anchor: String(r.anchor),
        comment: String(r.comment),
        resolved: Number(r.resolved) === 1,
        agent_reply: String(r.agent_reply ?? ""),
      })),
    });
  });
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const { id } = await ctx.params;
    const body = await readJsonBody<{ comments?: { anchor?: string; comment?: string }[]; apply?: boolean }>(request);
    const db = await ensureDb();
    const pageRows = await db.q("SELECT * FROM sg_pages WHERE id = ? AND user_id = ?", [id, user.id]);
    const page = pageRows[0];
    if (!page) return errorResponse("page not found", 404);

    // store incoming comments
    const incoming = (body.comments ?? []).filter((c) => String(c.comment ?? "").trim());
    for (const c of incoming) {
      await db.exec(
        "INSERT INTO sg_page_comments (id, page_id, user_id, anchor, comment, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        [ulid(), id, user.id, String(c.anchor ?? "").slice(0, 300), String(c.comment).slice(0, 2000), Date.now()],
      );
    }

    if (body.apply !== true) {
      return jsonResponse({ stored: incoming.length }, 201);
    }

    // batch apply: one agent turn with all open comments
    const openComments = await db.q("SELECT * FROM sg_page_comments WHERE page_id = ? AND resolved = 0 ORDER BY created_at", [id]);
    if (openComments.length === 0) return jsonResponse({ applied: 0 });
    const commentBlock = openComments
      .map((c) => `- Around "${String(c.anchor)}": ${String(c.comment)}`)
      .join("\n");

    const agentRows = await db.q("SELECT * FROM sg_agents WHERE id = ? AND user_id = ?", [String(page.agent_id || ""), user.id]);
    const agentRow = agentRows[0] ?? (await db.q("SELECT * FROM sg_agents WHERE user_id = ? AND is_primary = 1", [user.id]))[0];
    if (!agentRow) return errorResponse("no agent to apply edits", 400);

    const turn = await runTurn(
      {
        id: String(agentRow.id),
        user_id: user.id,
        name: String(agentRow.name),
        job: String(agentRow.job),
        is_primary: Number(agentRow.is_primary) === 1 ? 1 : 0,
      },
      user.id,
      [],
      `Apply these page edits. Current page "${String(page.title)}" content:\n\n${String(page.content).slice(0, 20_000)}\n\nComments to apply (use page.write to save the full edited content — edit ONLY around the anchors):\n${commentBlock}`,
    );
    for (const c of openComments) {
      await db.exec("UPDATE sg_page_comments SET resolved = 1, agent_reply = ? WHERE id = ?", [turn.reply.slice(0, 500), String(c.id)]);
    }
    await saveMessage(user.id, String(agentRow.id), "agent", `Applied ${openComments.length} page comment(s) on "${String(page.title)}":\n\n${turn.reply.slice(0, 2000)}`);
    await audit(user.id, "agent", "page.apply_comments", id, { count: openComments.length });
    return jsonResponse({ applied: openComments.length, reply: turn.reply });
  });
}
