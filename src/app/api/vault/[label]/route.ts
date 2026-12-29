import { NextRequest, NextResponse } from "next/server";
import { checkAuth } from "@/lib/auth";
import { q1, run } from "@/db";
import { openText } from "@/lib/seal";

// DELETE /api/vault/<label>  — revoke
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ label: string }> }) {
  const { label } = await ctx.params;
  if (!checkAuth(req, "/api/vault/" + label)) return NextResponse.json({ error: "bad or missing X-Sentinel-Secret" }, { status: 401 });
  await run(`DELETE FROM vault WHERE label=?`, [label]);
  return NextResponse.json({ removed: true });
}

// POST /api/vault/<label>/consume — INTERNAL: unseal for a use-site (browser
// fill / box push), never for a model context. One-time secrets self-delete.
export async function POST(req: NextRequest, ctx: { params: Promise<{ label: string }> }) {
  const { label } = await ctx.params;
  if (!checkAuth(req, "/api/vault/" + label + "/consume")) return NextResponse.json({ error: "bad or missing X-Sentinel-Secret" }, { status: 401 });
  const row = await q1<any>(`SELECT * FROM vault WHERE label=?`, [label]);
  if (!row) return NextResponse.json({ value: null });
  if (row.expires_at < Date.now()) {
    await run(`DELETE FROM vault WHERE label=?`, [label]);
    return NextResponse.json({ value: null, expired: true });
  }
  const value = openText({ s: row.s, iv: row.iv, tag: row.tag });
  if (row.one_time) await run(`DELETE FROM vault WHERE label=?`, [label]);
  return NextResponse.json({ value });
}
export const dynamic = "force-dynamic";
