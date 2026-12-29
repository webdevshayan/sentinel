// Approval gates — the consent-first layer. Sensitive ops become pending
// approval cards evaluated by Auto Review (an independent cheap model call);
// "Always allow" rules pre-approve recurring action types.
import { ensureDb } from "@/lib/db";
import { ulid } from "@/lib/ids";
import { audit } from "@/lib/audit";

export type RiskLevel = "low" | "medium" | "high";

export interface ApprovalRequest {
  op: string;
  summary: string;
  detail?: Record<string, unknown>;
  risk?: RiskLevel;
  runId?: string;
}

export async function ruleFor(userId: string, op: string): Promise<"always_allow" | "never" | null> {
  const db = await ensureDb();
  const rows = await db.q("SELECT decision FROM sg_approval_rules WHERE user_id = ? AND op = ?", [userId, op]);
  const row = rows[0];
  return row ? (String(row.decision) as "always_allow" | "never") : null;
}

export async function setRule(userId: string, op: string, decision: "always_allow" | "never" | "ask"): Promise<void> {
  const db = await ensureDb();
  if (decision === "ask") {
    await db.exec("DELETE FROM sg_approval_rules WHERE user_id = ? AND op = ?", [userId, op]);
  } else {
    await db.exec(
      "INSERT INTO sg_approval_rules (user_id, op, decision) VALUES (?, ?, ?) ON CONFLICT (user_id, op) DO UPDATE SET decision = EXCLUDED.decision",
      [userId, op, decision],
    );
  }
}

export async function createPendingApproval(
  userId: string,
  agentId: string,
  req: ApprovalRequest,
): Promise<string> {
  const db = await ensureDb();
  const id = ulid();
  await db.exec(
    "INSERT INTO sg_approvals (id, user_id, agent_id, run_id, op, summary, detail, risk, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)",
    [id, userId, agentId, req.runId ?? "", req.op, req.summary, JSON.stringify(req.detail ?? {}), req.risk ?? "medium", Date.now()],
  );
  await audit(userId, "agent", "approval.pending", req.op, { id, summary: req.summary });
  return id;
}

export async function decideApproval(
  userId: string,
  id: string,
  decision: "allow_once" | "always" | "deny",
): Promise<void> {
  const db = await ensureDb();
  const rows = await db.q("SELECT * FROM sg_approvals WHERE id = ? AND user_id = ? AND status = 'pending'", [id, userId]);
  const row = rows[0];
  if (!row) throw new Error("pending approval not found");
  const status = decision === "deny" ? "denied" : "allowed";
  await db.exec("UPDATE sg_approvals SET status = ?, decided_at = ? WHERE id = ?", [status, Date.now(), id]);
  if (decision === "always") {
    await setRule(userId, String(row.op), "always_allow");
  }
  await audit(userId, "user", `approval.${status}`, String(row.op), { id });
}

export async function listApprovals(userId: string, status?: string): Promise<Record<string, unknown>[]> {
  const db = await ensureDb();
  const rows = status
    ? await db.q("SELECT * FROM sg_approvals WHERE user_id = ? AND status = ? ORDER BY created_at DESC LIMIT 100", [userId, status])
    : await db.q("SELECT * FROM sg_approvals WHERE user_id = ? ORDER BY created_at DESC LIMIT 100", [userId]);
  return rows.map((r) => ({ ...r }));
}

export async function rulesList(userId: string): Promise<{ op: string; decision: string }[]> {
  const db = await ensureDb();
  const rows = await db.q("SELECT op, decision FROM sg_approval_rules WHERE user_id = ?", [userId]);
  return rows.map((r) => ({ op: String(r.op), decision: String(r.decision) }));
}

// Auto Review — an independent model pass that classifies how sensitive a
// proposed action is. On by default; it only ever makes things MORE careful,
// never less (it can raise risk, not lower it).
export async function autoReview(
  userId: string,
  summary: string,
  baseRisk: RiskLevel,
  reviewFn: (prompt: string) => Promise<string>,
): Promise<RiskLevel> {
  try {
    const out = await reviewFn(
      `Classify the risk of this autonomous agent action in one word: low, medium, or high.\nAction: ${summary}\nBaseline guess: ${baseRisk}\nReply with exactly one word.`,
    );
    const word = out.toLowerCase().trim();
    const order: RiskLevel[] = ["low", "medium", "high"];
    const got = order.indexOf(word as RiskLevel);
    if (got < 0) return baseRisk;
    return order[Math.max(order.indexOf(baseRisk), got)]!;
  } catch {
    return baseRisk; // reviewer unavailable → baseline stands
  }
}
