import { NextRequest, NextResponse } from "next/server";
import { checkAuth } from "@/lib/auth";
import { run } from "@/db";

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!checkAuth(req, "/api/routines/" + id)) return NextResponse.json({ error: "bad or missing X-Sentinel-Secret" }, { status: 401 });
  await run(`DELETE FROM routines WHERE id=?`, [id]);
  return NextResponse.json({ deleted: id });
}
export const dynamic = "force-dynamic";
