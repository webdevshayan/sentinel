import { requireUser } from "@/lib/auth";
import { handleRoute, readJsonBody, errorResponse, jsonResponse } from "@/lib/http";
import { listApprovals, decideApproval, rulesList, setRule } from "@/lib/approvals";
import { ensureDb } from "@/lib/db";
import { executeOp } from "@/lib/computer";
import { saveMessage } from "@/lib/agent";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const url = new URL(request.url);
    const status = url.searchParams.get("status") ?? undefined;
    const approvals = await listApprovals(user.id, status);
    return jsonResponse({ approvals, rules: await rulesList(user.id) });
  });
}

export async function POST(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const body = await readJsonBody<{ id?: string; decision?: string }>(request);
    const id = String(body.id ?? "");
    const decision = String(body.decision ?? "");
    if (!id || !["allow_once", "always", "deny"].includes(decision)) {
      return errorResponse("id and decision (allow_once|always|deny) are required");
    }
    const db = await ensureDb();
    const rows = await db.q("SELECT agent_id, op, detail FROM sg_approvals WHERE id = ? AND user_id = ? AND status = 'pending'", [id, user.id]);
    const row = rows[0];
    if (!row) return errorResponse("pending approval not found", 404);
    await decideApproval(user.id, id, decision as "allow_once" | "always" | "deny");

    let execution: unknown = null;
    if (decision !== "deny") {
      // approved — execute the stored op now and post the result to the thread
      const result = await executeOp(user.id, String(row.agent_id), String(row.op), JSON.parse(String(row.detail || "{}")), {}, { approved: true });
      execution = result;
      if (result.ok) {
        await saveMessage(
          user.id,
          String(row.agent_id),
          "agent",
          `Approved — I ran it: ${result.summary}\n\n${result.output}`.slice(0, 9000),
        );
      } else if (!result.output.startsWith("BLOCKED_FOR_APPROVAL")) {
        await saveMessage(user.id, String(row.agent_id), "agent", `I tried after your approval but it failed: ${result.output}`);
      }
    }
    return jsonResponse({ ok: true, execution });
  });
}
