import { requireUser } from "@/lib/auth";
import { handleRoute, jsonResponse } from "@/lib/http";
import { listRuns } from "@/lib/runs";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const url = new URL(request.url);
    const routineId = url.searchParams.get("routineId") ?? undefined;
    return jsonResponse({ runs: await listRuns(user.id, routineId) });
  });
}
