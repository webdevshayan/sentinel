import { ensureDb } from "@/lib/db";
import { ulid } from "@/lib/ids";

export async function audit(
  userId: string,
  actor: "user" | "agent" | "system",
  action: string,
  target = "",
  meta: Record<string, unknown> = {},
): Promise<void> {
  try {
    const db = await ensureDb();
    await db.exec(
      "INSERT INTO sg_audit (id, user_id, actor, action, target, meta, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [ulid(), userId, actor, action, target, JSON.stringify(meta), Date.now()],
    );
  } catch (err) {
    console.error("[sentinel] audit write failed:", err);
  }
}
