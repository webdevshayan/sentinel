// Vault — logins, cards, contacts, notes. Sealed at rest with AES-256-GCM.
// Plaintext never crosses the API: the vault returns labels only; values are
// opened server-side only for an approved action.
import { ensureDb } from "@/lib/db";
import { open, seal } from "@/lib/crypto";
import { ulid } from "@/lib/ids";

export interface VaultItem {
  id: string;
  label: string;
  kind: "login" | "card" | "contact" | "note";
  agent_id: string;
  created_at: number;
}

export async function addVaultItem(
  userId: string,
  label: string,
  kind: VaultItem["kind"],
  data: Record<string, unknown>,
  agentId = "",
): Promise<VaultItem> {
  const db = await ensureDb();
  const id = ulid();
  await db.exec(
    "INSERT INTO sg_vault (id, user_id, agent_id, label, kind, data_enc, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [id, userId, agentId, label, kind, seal(JSON.stringify(data)), Date.now()],
  );
  return { id, label, kind, agent_id: agentId, created_at: Date.now() };
}

export async function listVault(userId: string): Promise<VaultItem[]> {
  const db = await ensureDb();
  const rows = await db.q(
    "SELECT id, label, kind, agent_id, created_at FROM sg_vault WHERE user_id = ? ORDER BY created_at DESC",
    [userId],
  );
  return rows.map((r) => ({
    id: String(r.id),
    label: String(r.label),
    kind: String(r.kind) as VaultItem["kind"],
    agent_id: String(r.agent_id ?? ""),
    created_at: Number(r.created_at),
  }));
}

export async function deleteVaultItem(userId: string, id: string): Promise<void> {
  const db = await ensureDb();
  await db.exec("DELETE FROM sg_vault WHERE id = ? AND user_id = ?", [id, userId]);
}

export async function openVaultItem(userId: string, id: string): Promise<Record<string, unknown>> {
  const db = await ensureDb();
  const rows = await db.q("SELECT data_enc FROM sg_vault WHERE id = ? AND user_id = ?", [id, userId]);
  const row = rows[0];
  if (!row) throw new Error("vault item not found");
  return JSON.parse(open(String(row.data_enc))) as Record<string, unknown>;
}
