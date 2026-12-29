import { requireUser } from "@/lib/auth";
import { handleRoute, readJsonBody, errorResponse, jsonResponse } from "@/lib/http";
import { addMemory, listMemories, deleteMemory, forgetAgent } from "@/lib/memory";

export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const { id } = await ctx.params;
    return jsonResponse({ memories: await listMemories(user.id, id) });
  });
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const { id } = await ctx.params;
    const body = await readJsonBody<{ text?: string; kind?: string }>(request);
    const text = String(body.text ?? "").trim();
    if (!text) return errorResponse("text is required");
    const kind = (["fact", "preference", "process", "goal"].includes(String(body.kind)) ? String(body.kind) : "fact") as "fact";
    const memory = await addMemory(user.id, id, kind, text);
    return jsonResponse({ memory }, 201);
  });
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const { id } = await ctx.params;
    const url = new URL(request.url);
    const memoryId = url.searchParams.get("memoryId");
    if (url.searchParams.get("all") === "1") {
      const n = await forgetAgent(user.id, id);
      return jsonResponse({ forgotten: n });
    }
    if (!memoryId) return errorResponse("memoryId or all=1 required");
    await deleteMemory(user.id, memoryId);
    return jsonResponse({ ok: true });
  });
}
