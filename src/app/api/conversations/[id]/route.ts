import { NextRequest, NextResponse } from "next/server";
import { checkAuth } from "@/lib/auth";
import { q } from "@/db";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!checkAuth(req, "/api/conversations/" + id)) return NextResponse.json({ error: "bad or missing X-Sentinel-Secret" }, { status: 401 });
  const jobs = await q<any>(`SELECT * FROM jobs WHERE conversation_id=? ORDER BY created_at`, [id]);
  const messages: any[] = [];
  for (const j of jobs) {
    messages.push({ role: "user", content: j.text, job: j.id });
    if (j.status === "done" && j.reply) messages.push({ role: "assistant", content: j.reply, job: j.id });
  }
  return NextResponse.json({ messages });
}
export const dynamic = "force-dynamic";
