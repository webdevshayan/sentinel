import { requireUser } from "@/lib/auth";
import { handleRoute, readJsonBody, errorResponse, jsonResponse } from "@/lib/http";
import { ensureDb } from "@/lib/db";
import { ulid } from "@/lib/ids";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const db = await ensureDb();
    const pages = await db.q("SELECT id, title, agent_id, updated_at, substr(content,1,140) as preview FROM sg_pages WHERE user_id = ? ORDER BY updated_at DESC LIMIT 100", [user.id]);
    return jsonResponse({ pages });
  });
}

export async function POST(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const body = await readJsonBody<{ title?: string; content?: string }>(request);
    const title = String(body.title ?? "").trim();
    if (!title) return errorResponse("title required");
    const db = await ensureDb();
    const id = ulid();
    await db.exec(
      "INSERT INTO sg_pages (id, user_id, agent_id, title, content, updated_at, created_at) VALUES (?, ?, '', ?, ?, ?, ?)",
      [id, user.id, title, String(body.content ?? ""), Date.now(), Date.now()],
    );
    return jsonResponse({ page: { id, title } }, 201);
  });
}
