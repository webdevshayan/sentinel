import { ensureDb } from "@/lib/db";
import { hashPassword, verifyPassword, signSession, verifySession, constantTimeEqual } from "@/lib/crypto";
import { ulid, token } from "@/lib/ids";
import { HttpError } from "@/lib/http";
import type { Row } from "@/lib/db";

export const SESSION_COOKIE = "sentinel_session";
const SESSION_TTL = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface User {
  id: string;
  email: string;
  created_at: number;
}

function rowToUser(row: Row): User {
  return {
    id: String(row.id),
    email: String(row.email),
    created_at: Number(row.created_at),
  };
}

export async function registerUser(emailRaw: string, password: string): Promise<User> {
  const email = emailRaw.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, "invalid email");
  if (password.length < 8) throw new HttpError(400, "password must be at least 8 characters");
  const db = await ensureDb();
  const existing = await db.q("SELECT id FROM sg_users WHERE email = ?", [email]);
  if (existing.length > 0) throw new HttpError(409, "email already registered");
  const user: User = { id: ulid(), email, created_at: Date.now() };
  await db.exec("INSERT INTO sg_users (id, email, pw_hash, created_at) VALUES (?, ?, ?, ?)", [
    user.id,
    user.email,
    hashPassword(password),
    user.created_at,
  ]);
  await ensurePrimaryAgent(db, user.id);
  return user;
}

async function ensurePrimaryAgent(db: Awaited<ReturnType<typeof ensureDb>>, userId: string): Promise<void> {
  const primary = { id: ulid(), name: "Primary", job: "Main point of contact — coordinates the other agents and handles anything unassigned." };
  await db.exec(
    "INSERT INTO sg_agents (id, user_id, name, job, section, is_primary, ord, created_at) VALUES (?, ?, ?, ?, 'main', 1, 0, ?)",
    [primary.id, userId, primary.name, primary.job, Date.now()],
  );
}

export async function loginUser(emailRaw: string, password: string): Promise<User> {
  const email = emailRaw.trim().toLowerCase();
  const db = await ensureDb();
  const rows = await db.q("SELECT * FROM sg_users WHERE email = ?", [email]);
  const row = rows[0];
  if (!row || !verifyPassword(password, String(row.pw_hash))) {
    throw new HttpError(401, "invalid email or password");
  }
  return rowToUser(row);
}

export function sessionCookie(userId: string): { name: string; value: string; maxAge: number } {
  return { name: SESSION_COOKIE, value: signSession(userId, SESSION_TTL), maxAge: Math.floor(SESSION_TTL / 1000) };
}

export function clearCookie(): { name: string; value: string; maxAge: number } {
  return { name: SESSION_COOKIE, value: "", maxAge: 0 };
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return rest.join("=");
  }
  return null;
}

export async function requireUser(request: Request): Promise<User> {
  const raw = readCookie(request, SESSION_COOKIE);
  if (!raw) throw new HttpError(401, "not signed in");
  const userId = verifySession(raw);
  if (!userId) throw new HttpError(401, "session expired — sign in again");
  const db = await ensureDb();
  const rows = await db.q("SELECT * FROM sg_users WHERE id = ?", [userId]);
  const row = rows[0];
  if (!row) throw new HttpError(401, "account gone");
  return rowToUser(row);
}

// Bearer-token auth used by machine endpoints (webhooks, MCP-style calls).
export async function requireBearer(request: Request, expectedToken: string): Promise<void> {
  const header = request.headers.get("authorization") ?? "";
  const got = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!got || !constantTimeEqual(got, expectedToken)) throw new HttpError(401, "bad or missing bearer token");
}

export function newWebhookToken(): string {
  return "whk_" + token(20);
}
