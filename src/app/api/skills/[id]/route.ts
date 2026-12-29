import { NextRequest, NextResponse } from "next/server";
import { checkAuth } from "@/lib/auth";
import { readSkill } from "@/lib/skills";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!checkAuth(req, "/api/skills/" + id)) return NextResponse.json({ error: "bad or missing X-Sentinel-Secret" }, { status: 401 });
  const md = readSkill(id);
  return md ? NextResponse.json({ id, markdown: md }) : NextResponse.json({ error: "no such skill" }, { status: 404 });
}
export const dynamic = "force-dynamic";
