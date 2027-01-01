import { requireUser } from "@/lib/auth";
import { handleRoute, readJsonBody, errorResponse, jsonResponse } from "@/lib/http";
import { listFiles, readFile, writeFile, deleteFile } from "@/lib/files";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const url = new URL(request.url);
    const path = url.searchParams.get("path");
    if (path !== null) {
      if (path.includes("..")) return errorResponse("path traversal rejected");
      const file = await readFile(user.id, path);
      return jsonResponse({ file });
    }
    const dir = url.searchParams.get("dir") ?? "/";
    if (dir.includes("..")) return errorResponse("path traversal rejected");
    const listing = await listFiles(user.id, dir);
    return jsonResponse(listing);
  });
}

export async function POST(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const body = await readJsonBody<{ path?: string; contentB64?: string }>(request);
    const path = String(body.path ?? "");
    const contentB64 = String(body.contentB64 ?? "");
    if (!path || !contentB64) return errorResponse("path and contentB64 are required");
    if (path.includes("..")) return errorResponse("path traversal rejected");
    const written = await writeFile(user.id, path, contentB64);
    return jsonResponse({ written }, 201);
  });
}

export async function DELETE(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const url = new URL(request.url);
    const path = url.searchParams.get("path");
    if (!path) return errorResponse("path required");
    if (path.includes("..")) return errorResponse("path traversal rejected");
    return jsonResponse({ deleted: await deleteFile(user.id, path) });
  });
}
