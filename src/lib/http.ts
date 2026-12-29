export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

export function errorResponse(message: string, status = 400, code?: string): Response {
  return jsonResponse({ error: message, ...(code ? { code } : {}) }, status);
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function handleRoute(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof HttpError) return errorResponse(err.message, err.status);
    console.error("[sentinel] route error:", err);
    return errorResponse("internal error", 500);
  }
}

export async function readJsonBody<T = Record<string, unknown>>(request: Request): Promise<T> {
  try {
    const body = (await request.json()) as T;
    if (!body || typeof body !== "object") throw new Error("not an object");
    return body;
  } catch {
    throw new HttpError(400, "invalid JSON body");
  }
}

export function str(v: unknown, field: string, max = 100_000): string {
  if (typeof v !== "string" || v.length === 0 || v.length > max) {
    throw new HttpError(400, `invalid field: ${field}`);
  }
  return v;
}

export function optStr(v: unknown, max = 100_000): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string" || v.length > max) throw new HttpError(400, "invalid string field");
  return v;
}

export function num(v: unknown, field: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new HttpError(400, `invalid field: ${field}`);
  return v;
}
