// Webhook trigger endpoint — event source for routines (Slack, GitHub,
// Linear, Sentry, PagerDuty, email-to-webhook bridges, anything that can
// POST). Events are stored; the next tick runs the bound routine.
import { ensureDb } from "@/lib/db";
import { handleRoute, jsonResponse, HttpError } from "@/lib/http";
import { getRoutineByToken } from "@/lib/routines";
import { ulid } from "@/lib/ids";
import { tick } from "@/lib/tick";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(request: Request, ctx: { params: Promise<{ token: string }> }): Promise<Response> {
  return handleRoute(async () => {
    const { token } = await ctx.params;
    const db = await ensureDb();
    const routine = await getRoutineByToken(token);
    if (!routine) throw new HttpError(404, "unknown webhook token");
    let payload: Record<string, unknown> = {};
    try {
      const text = await request.text();
      payload = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      payload = { raw: (await request.text().catch(() => "")).slice(0, 4000) };
    }
    await db.exec(
      "INSERT INTO sg_webhook_events (id, user_id, token, payload, consumed, created_at) VALUES (?, ?, ?, ?, 0, ?)",
      [ulid(), routine.user_id, token, JSON.stringify(payload).slice(0, 8000), Date.now()],
    );
    // opportunistic immediate execution; falls back to the next heartbeat
    let ticked: unknown = null;
    try {
      ticked = await tick(routine.user_id);
    } catch {
      ticked = null;
    }
    return jsonResponse({ accepted: true, ticked });
  });
}
