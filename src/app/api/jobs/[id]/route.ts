import { NextRequest, NextResponse } from "next/server";
import { checkAuth } from "@/lib/auth";
import { getJobWithKick, jobView } from "@/lib/agent";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!checkAuth(req, "/api/jobs/" + id)) return NextResponse.json({ error: "bad or missing X-Sentinel-Secret" }, { status: 401 });
  const url = new URL(req.url);
  const job = await getJobWithKick(id, url.searchParams.get("seen") === "1");
  if (!job) return NextResponse.json({ error: "no such job" }, { status: 404 });
  return NextResponse.json(await jobView(job));
}
export const dynamic = "force-dynamic";
