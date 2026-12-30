// The 24/7 pulse. Called by: Vercel Cron (vercel.json), the GitHub Actions
// heartbeat (every 5 min — the real pulse on Hobby), external pingers, and
// webhook deliveries. Auth: ?secret= or Authorization: Bearer CRON_SECRET.
import { handleRoute, errorResponse, jsonResponse } from "@/lib/http";
import { tick } from "@/lib/tick";
import { constantTimeEqual } from "@/lib/crypto";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  const url = new URL(request.url);
  const given = url.searchParams.get("secret") ?? "";
  const bearer = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  if (!secret) return false; // no CRON_SECRET configured → ticks only run inside webhook opportunistically
  if (constantTimeEqual(given, secret) || constantTimeEqual(bearer, secret)) return true;
  // Vercel Cron cannot send headers or interpolate env into vercel.json paths.
  // Opt in per-environment to trust Vercel's x-vercel-cron marker (off by default;
  // the GitHub Actions heartbeat with a real secret is the recommended pulse).
  return process.env.CRON_TRUST_VERCEL_CRON === "1" && request.headers.get("x-vercel-cron") === "1";
}

export async function GET(request: Request): Promise<Response> {
  return handleRoute(async () => {
    if (!authorized(request)) return errorResponse("bad or missing tick secret", 401);
    const result = await tick();
    return jsonResponse(result);
  });
}

export async function POST(request: Request): Promise<Response> {
  return GET(request);
}
