import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { SESSION_COOKIE } from "@/lib/auth";
import { verifySession } from "@/lib/crypto";
import { ensureDb } from "@/lib/db";
import { ShellClient } from "@/components/shell";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE)?.value ?? "";
  const userId = raw ? verifySession(raw) : null;
  if (!userId) redirect("/signin");

  let agents: { id: string; name: string; is_primary: boolean; section: string }[] = [];
  let email = "";
  try {
    const db = await ensureDb();
    const userRows = await db.q("SELECT email FROM sg_users WHERE id = ?", [userId]);
    email = userRows[0] ? String(userRows[0].email) : "";
    const rows = await db.q("SELECT id, name, is_primary, section FROM sg_agents WHERE user_id = ? ORDER BY ord, created_at", [userId]);
    agents = rows.map((r) => ({ id: String(r.id), name: String(r.name), is_primary: Number(r.is_primary) === 1, section: String(r.section) }));
  } catch (err) {
    // DB not configured yet — shell still renders; pages surface the error
    console.error("[sentinel] shell load:", err);
  }

  return <ShellClient email={email} agents={agents}>{children}</ShellClient>;
}
