import { requireUser } from "@/lib/auth";
import { handleRoute, readJsonBody, errorResponse, jsonResponse } from "@/lib/http";
import { listVault, addVaultItem, deleteVaultItem, type VaultItem } from "@/lib/vault";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    return jsonResponse({ items: await listVault(user.id) });
  });
}

export async function POST(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const body = await readJsonBody<{ label?: string; kind?: string; data?: Record<string, unknown> }>(request);
    const label = String(body.label ?? "").trim();
    const kind = (["login", "card", "contact", "note"].includes(String(body.kind)) ? String(body.kind) : "login") as VaultItem["kind"];
    const data = body.data ?? {};
    if (!label) return errorResponse("label is required");
    if (Object.keys(data).length === 0) return errorResponse("data is required (e.g. {username, password})");
    const item = await addVaultItem(user.id, label, kind, data);
    return jsonResponse({ item }, 201);
  });
}

export async function DELETE(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (!id) return errorResponse("id required");
    await deleteVaultItem(user.id, id);
    return jsonResponse({ ok: true });
  });
}
