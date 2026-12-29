import { requireUser } from "@/lib/auth";
import { handleRoute, readJsonBody, errorResponse, jsonResponse, HttpError } from "@/lib/http";
import { listTools, callTool } from "@/lib/mcp";

export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const { id } = await ctx.params;
    try {
      return jsonResponse({ tools: await listTools(user.id, id) });
    } catch (err) {
      throw new HttpError(502, `connector unreachable: ${err instanceof Error ? err.message : "unknown"}`);
    }
  });
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const { id } = await ctx.params;
    const body = await readJsonBody<{ tool?: string; args?: Record<string, unknown> }>(request);
    const tool = String(body.tool ?? "");
    if (!tool) return errorResponse("tool required");
    const result = await callTool(user.id, id, tool, body.args ?? {});
    return jsonResponse({ result });
  });
}
