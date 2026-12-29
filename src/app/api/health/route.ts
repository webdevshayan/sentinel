import { dbUrl, ensureDb } from "@/lib/db";
import { jsonResponse } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const hasDb = Boolean(dbUrl());
  const hasSecret = Boolean(process.env.SESSION_SECRET || process.env.ENCRYPTION_KEY);
  let persistent = false;
  if (hasDb) {
    try {
      await ensureDb();
      persistent = true;
    } catch {
      persistent = false;
    }
  }
  return jsonResponse({
    status: "ok",
    service: "sentinel",
    version: "0.1.0",
    persistent,
    providerConfigured: hasDb,
    secretsConfigured: hasSecret,
    time: new Date().toISOString(),
  });
}
