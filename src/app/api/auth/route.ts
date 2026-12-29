import { registerUser, loginUser, sessionCookie, clearCookie, requireUser } from "@/lib/auth";
import { jsonResponse, handleRoute, readJsonBody, errorResponse } from "@/lib/http";
import { rateLimit, clientIp } from "@/lib/ratelimit";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

function cookieHeader(c: { name: string; value: string; maxAge: number }): string {
  return `${c.name}=${c.value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${c.maxAge}${process.env.NODE_ENV === "production" ? "; Secure" : ""}`;
}

export async function POST(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const url = new URL(request.url);
    const mode = url.searchParams.get("mode") ?? "login";
    if (!rateLimit(`auth:${clientIp(request)}`, 10, 60_000)) {
      return errorResponse("too many attempts — wait a minute", 429);
    }
    const body = await readJsonBody<{ email?: string; password?: string }>(request);
    const email = String(body.email ?? "");
    const password = String(body.password ?? "");
    if (mode === "register") {
      const user = await registerUser(email, password);
      await audit(user.id, "user", "auth.register", email, {});
      const c = sessionCookie(user.id);
      return new Response(JSON.stringify({ user: { id: user.id, email: user.email } }), {
        headers: { "content-type": "application/json", "set-cookie": cookieHeader(c) },
      });
    }
    const user = await loginUser(email, password);
    await audit(user.id, "user", "auth.login", email, {});
    const c = sessionCookie(user.id);
    return new Response(JSON.stringify({ user: { id: user.id, email: user.email } }), {
      headers: { "content-type": "application/json", "set-cookie": cookieHeader(c) },
    });
  });
}

export async function DELETE(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    await audit(user.id, "user", "auth.logout", "", {});
    return new Response(JSON.stringify({ ok: true }), {
      headers: { "content-type": "application/json", "set-cookie": cookieHeader(clearCookie()) },
    });
  });
}

export async function GET(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    return jsonResponse({ user: { id: user.id, email: user.email } });
  });
}
