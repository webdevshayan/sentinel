import { assertPublicUrl } from "@/lib/nodes";
import { requireUser } from "@/lib/auth";
import { handleRoute, readJsonBody, errorResponse, jsonResponse } from "@/lib/http";
import { listConnectors, addConnector, deleteConnector } from "@/lib/mcp";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    return jsonResponse({ connectors: await listConnectors(user.id) });
  });
}

export async function POST(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const body = await readJsonBody<{ name?: string; url?: string; token?: string; allowTools?: string[] }>(request);
    const name = String(body.name ?? "").trim();
    const url = String(body.url ?? "").trim();
    if (!name || !/^https?:\/\//.test(url)) return errorResponse("name and https URL required");
    try {
      await assertPublicUrl(url);
    } catch (e) {
      return errorResponse(e instanceof Error ? e.message : "URL rejected");
    }
    const connector = await addConnector(user.id, name, url, String(body.token ?? ""), { allowTools: body.allowTools ?? [] });
    return jsonResponse({ connector }, 201);
  });
}

export async function DELETE(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (!id) return errorResponse("id required");
    await deleteConnector(user.id, id);
    return jsonResponse({ ok: true });
  });
}
