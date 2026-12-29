import { requireUser } from "@/lib/auth";
import { handleRoute, readJsonBody, errorResponse, jsonResponse } from "@/lib/http";
import { rulesList, setRule } from "@/lib/approvals";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    return jsonResponse({ rules: await rulesList(user.id) });
  });
}

export async function POST(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const body = await readJsonBody<{ op?: string; decision?: string }>(request);
    const op = String(body.op ?? "");
    const decision = String(body.decision ?? "");
    if (!op || !["always_allow", "never", "ask"].includes(decision)) {
      return errorResponse("op and decision (always_allow|never|ask) are required");
    }
    await setRule(user.id, op, decision as "always_allow" | "never" | "ask");
    return jsonResponse({ rules: await rulesList(user.id) });
  });
}
