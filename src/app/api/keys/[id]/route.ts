import { requireUser } from "@/lib/auth";
import { handleRoute, errorResponse, jsonResponse } from "@/lib/http";
import { deleteKey } from "@/lib/keypool";

export const dynamic = "force-dynamic";

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const { id } = await ctx.params;
    await deleteKey(user.id, id);
    return jsonResponse({ ok: true });
  });
}

export async function POST(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const { id } = await ctx.params;
    void id;
    return errorResponse("use /api/keys/[id]/probe to probe a specific key");
  });
}
