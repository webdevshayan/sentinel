// Sentinel API auth — X-Sentinel-Secret or Bearer; cookie for the UI.
// /api/health is always open (liveness); /api/tick also accepts CRON_SECRET
// (Vercel cron / GitHub Actions heartbeat). Unset secret = open mode (personal box).

export function checkAuth(req: Request, path: string): boolean {
  const secret = process.env.SENTINEL_SECRET;
  if (!secret) return true;
  if (path === "/api/health") return true;
  if (path === "/api/login") return true; // the login handshake itself
  if (path === "/api/tick") {
    const cron = process.env.CRON_SECRET;
    const auth = String(req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (cron && auth && auth === cron) return true;
  }
  const x = String(req.headers.get("x-sentinel-secret") || "").trim();
  if (x && x === secret) return true;
  const bearer = String(req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (bearer && bearer === secret) return true;
  const cookie = String(req.headers.get("cookie") || "").match(/sentinel_secret=([^;]+)/)?.[1];
  if (cookie && decodeURIComponent(cookie) === secret) return true;
  return false;
}
