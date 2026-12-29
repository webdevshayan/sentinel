// Direct computer-use endpoint — the mobile app and web UI call this for
// one-off ops (screenshot, navigate, shell on the node…) without a full chat
// turn. The same consent-first rules apply via executeOp.
import { requireUser } from "@/lib/auth";
import { handleRoute, readJsonBody, errorResponse, jsonResponse } from "@/lib/http";
import { executeOp } from "@/lib/computer";
import { rateLimit } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    if (!rateLimit(`computer:${user.id}`, 30, 60_000)) return errorResponse("rate limited", 429);
    const body = await readJsonBody<{ agentId?: string; op?: string; args?: Record<string, unknown> }>(request);
    const op = String(body.op ?? "");
    const agentId = String(body.agentId ?? "");
    if (!op || !agentId) return errorResponse("op and agentId are required");
    const result = await executeOp(user.id, agentId, op, body.args ?? {});
    return jsonResponse({ result });
  });
}
