import { requireUser } from "@/lib/auth";
import { handleRoute, readJsonBody, errorResponse, jsonResponse } from "@/lib/http";
import { listRoutines, createRoutine } from "@/lib/routines";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const url = new URL(request.url);
    const agentId = url.searchParams.get("agentId") ?? undefined;
    return jsonResponse({ routines: await listRoutines(user.id, agentId) });
  });
}

export async function POST(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const body = await readJsonBody<{ agentId?: string; name?: string; trigger?: string; schedule?: string; prompt?: string }>(request);
    const agentId = String(body.agentId ?? "");
    const name = String(body.name ?? "").trim();
    const prompt = String(body.prompt ?? "").trim();
    const kind = body.trigger === "webhook" ? ("webhook" as const) : ("schedule" as const);
    if (!agentId || !name || !prompt) return errorResponse("agentId, name and prompt are required");
    if (kind === "schedule" && !String(body.schedule ?? "").trim()) return errorResponse("schedule is required (e.g. \"every weekday at 8am\")");
    try {
      const routine = await createRoutine(user.id, agentId, name, kind, String(body.schedule ?? ""), prompt);
      return jsonResponse({ routine }, 201);
    } catch (err) {
      return errorResponse(err instanceof Error ? err.message : "could not create routine");
    }
  });
}
