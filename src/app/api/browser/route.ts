import { requireUser } from "@/lib/auth";
import { handleRoute, readJsonBody, errorResponse, jsonResponse } from "@/lib/http";
import { listBrowserProviders, addBrowserProvider, addBrowserKey, deleteBrowserKey } from "@/lib/browser";
import { ensureDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const db = await ensureDb();
    const providers = await listBrowserProviders(user.id);
    const out = [];
    for (const p of providers) {
      const rows = await db.q("SELECT id, label, status, limited_until, last_used_at, project_id FROM sg_browser_keys WHERE user_id = ? AND provider_id = ?", [user.id, p.id]);
      out.push({
        ...p,
        keys: rows.map((r) => ({
          id: String(r.id),
          label: String(r.label),
          status: String(r.status),
          limited_until: Number(r.limited_until),
          last_used_at: Number(r.last_used_at),
          project_id: String(r.project_id ?? ""),
        })),
      });
    }
    return jsonResponse({ providers: out });
  });
}

export async function POST(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const body = await readJsonBody<{
      name?: string; kind?: string; baseUrl?: string;
      providerId?: string; keyLabel?: string; apiKey?: string; projectId?: string;
    }>(request);
    if (body.providerId && body.apiKey) {
      const key = await addBrowserKey(user.id, String(body.providerId), String(body.keyLabel ?? ""), String(body.apiKey), String(body.projectId ?? ""));
      return jsonResponse({ key }, 201);
    }
    const name = String(body.name ?? "").trim();
    const kind = body.kind === "cdp" ? ("cdp" as const) : ("browserbase" as const);
    const baseUrl = String(body.baseUrl ?? (kind === "browserbase" ? "https://api.browserbase.com/v1" : "")).trim();
    if (!name) return errorResponse("provider name is required");
    if (kind === "cdp" && !/^wss?:\/\//.test(baseUrl)) return errorResponse("a CDP provider needs a wss:// endpoint URL");
    const provider = await addBrowserProvider(user.id, name, kind, baseUrl);
    return jsonResponse({ provider }, 201);
  });
}

export async function DELETE(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const url = new URL(request.url);
    const keyId = url.searchParams.get("keyId");
    if (keyId) {
      await deleteBrowserKey(user.id, keyId);
      return jsonResponse({ ok: true });
    }
    return errorResponse("keyId required");
  });
}
