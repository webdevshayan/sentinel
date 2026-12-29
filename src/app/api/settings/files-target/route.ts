import { requireUser } from "@/lib/auth";
import { handleRoute, readJsonBody, errorResponse, jsonResponse } from "@/lib/http";
import { getFileTarget, setFileTarget } from "@/lib/files";
import { listNodes } from "@/lib/nodes";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    return jsonResponse({ fileTarget: await getFileTarget(user.id), nodes: await listNodes(user.id) });
  });
}

export async function POST(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const body = await readJsonBody<{ nodeId?: string | null }>(request);
    if (body.nodeId !== undefined && body.nodeId !== null && !String(body.nodeId)) {
      return errorResponse("invalid nodeId");
    }
    await setFileTarget(user.id, body.nodeId ? String(body.nodeId) : null);
    return jsonResponse({ fileTarget: await getFileTarget(user.id) });
  });
}
