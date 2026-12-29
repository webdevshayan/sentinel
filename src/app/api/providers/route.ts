import { requireUser } from "@/lib/auth";
import { handleRoute, readJsonBody, errorResponse, jsonResponse } from "@/lib/http";
import { listAiProviders, addAiProvider, deleteAiProvider } from "@/lib/llmProviders";
import { listProviderKeys, addKey } from "@/lib/keypool";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const providers = await listAiProviders(user.id);
    const withKeys = [];
    for (const p of providers) {
      const keys = await listProviderKeys(user.id, p.id);
      withKeys.push({
        ...p,
        keys: keys.map((k) => ({
          id: k.id,
          label: k.label,
          status: k.status,
          limited_until: k.limited_until,
          last_used_at: k.last_used_at,
        })),
      });
    }
    return jsonResponse({ providers: withKeys });
  });
}

export async function POST(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const body = await readJsonBody<{
      name?: string; baseUrl?: string; model?: string;
      providerId?: string; keyLabel?: string; apiKey?: string;
    }>(request);
    // two modes: create a provider, or attach a key to one
    if (body.providerId && body.apiKey) {
      if (!rateOk()) return errorResponse("slow down", 429);
      const key = await addKey(user.id, String(body.providerId), String(body.keyLabel ?? ""), String(body.apiKey));
      return jsonResponse({ key: { id: key.id, label: key.label, status: key.status } }, 201);
    }
    const name = String(body.name ?? "").trim();
    const baseUrl = String(body.baseUrl ?? "").trim();
    const model = String(body.model ?? "").trim();
    if (!name || !baseUrl || !model) return errorResponse("name, baseUrl and model are required");
    if (!/^https?:\/\//.test(baseUrl)) return errorResponse("baseUrl must be an https URL");
    const provider = await addAiProvider(user.id, name, baseUrl, model);
    return jsonResponse({ provider }, 201);

    function rateOk(): boolean {
      return true;
    }
  });
}

export async function DELETE(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const url = new URL(request.url);
    const providerId = url.searchParams.get("providerId");
    if (!providerId) return errorResponse("providerId required");
    await deleteAiProvider(user.id, providerId);
    return jsonResponse({ ok: true });
  });
}
