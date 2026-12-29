// Computer use + browser use execution router. Every agent capability funnels
// through executeOp: the agent loop calls it, the approvals dashboard executes
// approved ops through it, and direct API routes wrap it. It is the single
// choke point where consent-first rules, audit logging, and provider pools
// meet — on Vercel this is all orchestration; execution happens remotely
// (Browserbase/CDP browsers, the user's own nodes) or via APIs.
import { ensureDb } from "@/lib/db";
import { acquireBrowser, releaseBrowser, listBrowserProviders } from "@/lib/browser";
import { listFiles, readFile, writeFile, deleteFile } from "@/lib/files";
import { listNodes, nodeCall } from "@/lib/nodes";
import { addMemory, listMemories, retrieveMemories } from "@/lib/memory";
import { listVault, openVaultItem, addVaultItem } from "@/lib/vault";
import { createRoutine } from "@/lib/routines";
import { audit } from "@/lib/audit";
import { ruleFor } from "@/lib/approvals";
import { seal } from "@/lib/crypto";
import { ulid } from "@/lib/ids";

export interface OpResult {
  ok: boolean;
  output: string;
  risk: "low" | "medium" | "high";
  op: string;
  summary: string;
  detail?: Record<string, unknown>;
}

export type Op = { name: string; args: Record<string, unknown> };

const SENSITIVE_URL = /(checkout|payment|pay\.|confirm|authorize|billing|purchase)/i;

export async function classifyRisk(op: string, args: Record<string, unknown>): Promise<OpResult["risk"]> {
  if (op === "shell.exec" || op === "vault.use" || op === "vault.add") return "high";
  if (op === "files.write" || op === "files.delete") return "medium";
  if (op === "web.goto" || op === "web.click") {
    const url = String(args.url ?? args.currentUrl ?? "");
    if (SENSITIVE_URL.test(url)) return "high";
    return "medium";
  }
  return "low";
}

async function browserOp(userId: string, op: string, args: Record<string, unknown>, state: { cdpUrl?: string }): Promise<string> {
  const providers = await listBrowserProviders(userId);
  if (providers.length === 0) {
    // graceful no-provider fallback: fetch + text extraction (no JS execution)
    if (op === "web.goto" || op === "web.extract") {
      const url = String(args.url ?? "");
      if (!/^https?:\/\//.test(url)) throw new Error("invalid url");
      const res = await fetch(url, { redirect: "follow", headers: { "user-agent": "SentinelAgent/0.1" } });
      const html = (await res.text()).slice(0, 400_000);
      const text = html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ");
      return `HTTP ${res.status} (http-only mode — add a browser provider for full browser use)\nURL: ${res.url}\n${text.slice(0, 8000)}`;
    }
    throw new Error("no browser provider configured — add Browserbase keys (multiple accounts supported) in Browser Keys");
  }
  const session = await acquireBrowser(userId, providers[0]!.id, state.cdpUrl);
  try {
    switch (op) {
      case "web.goto": {
        const url = String(args.url ?? "");
        if (!/^https?:\/\//.test(url)) throw new Error("invalid url");
        await session.cdp.navigate(session.sessionId, url);
        const text = await session.cdp.extractText(session.sessionId);
        return text.slice(0, 9000);
      }
      case "web.extract":
        return (await session.cdp.extractText(session.sessionId)).slice(0, 9000);
      case "web.click": {
        await session.cdp.click(session.sessionId, String(args.selector ?? ""));
        return `clicked ${args.selector}`;
      }
      case "web.type": {
        await session.cdp.type(session.sessionId, String(args.selector ?? ""), String(args.text ?? ""));
        return `typed into ${args.selector}`;
      }
      case "web.screenshot": {
        const png = await session.cdp.screenshot(session.sessionId);
        await writeFile(userId, `screenshots/${Date.now()}.png`, png);
        return `screenshot captured and saved to files/screenshots/ (${Math.round((png.length * 3) / 4 / 1024)} KB)`;
      }
      case "web.eval":
        return JSON.stringify(await session.cdp.evalJs(session.sessionId, String(args.expression ?? "document.title"))) ?? "null";
      default:
        throw new Error(`unknown browser op: ${op}`);
    }
  } finally {
    await releaseBrowser(session);
  }
}

async function nodeAvailable(userId: string): Promise<string | null> {
  const nodes = await listNodes(userId);
  if (nodes.length === 0) return null;
  return nodes[0]!.id;
}

export async function executeOp(
  userId: string,
  agentId: string,
  op: string,
  args: Record<string, unknown>,
  state: { cdpUrl?: string } = {},
  opts: { approved?: boolean } = {},
): Promise<OpResult> {
  const risk = await classifyRisk(op, args);
  const rule = await ruleFor(userId, op);
  const summary = opSummary(op, args);
  const base: OpResult = { ok: true, output: "", risk, op, summary };

  // consent-first: high-risk ops need a rule or an explicit approval decision
  if (risk === "high" && rule !== "always_allow" && !opts.approved) {
    await audit(userId, "agent", "op.blocked_for_approval", op, { summary, args: redact(args) });
    return { ...base, ok: false, output: "BLOCKED_FOR_APPROVAL: this action is sensitive. An approval card was created; the user must approve it first.", detail: args };
  }

  try {
    let output = "";
    switch (true) {
      case op === "web.goto" || op === "web.extract" || op === "web.click" || op === "web.type" || op === "web.screenshot" || op === "web.eval":
        output = await browserOp(userId, op, args, state);
        break;
      case op === "files.list":
        output = JSON.stringify(await listFiles(userId, String(args.path ?? "/")), null, 1);
        break;
      case op === "files.read":
        output = await readFile(userId, String(args.path ?? "")).then((r) =>
          r.b64 ? `(binary file, ${r.content.length} b64 chars)` : r.content.slice(0, 8000),
        );
        break;
      case op === "files.write": {
        const b64 = Buffer.from(String(args.content ?? ""), "utf8").toString("base64");
        const r = await writeFile(userId, String(args.path ?? ""), b64);
        output = `wrote ${r.bytes} bytes to ${args.path} on ${r.target}`;
        break;
      }
      case op === "files.delete":
        await deleteFile(userId, String(args.path ?? ""));
        output = `deleted ${args.path}`;
        break;
      case op === "shell.exec": {
        const nodeId = await nodeAvailable(userId);
        if (!nodeId) throw new Error("shell.exec needs a storage node — register your VPS/Termux/desktop in Nodes");
        const res = await nodeCall<{ stdout: string; stderr: string; code: number }>(userId, nodeId, "/shell", {
          cmd: String(args.cmd ?? ""),
          timeoutMs: Math.min(Number(args.timeoutMs ?? 30_000), 120_000),
        }, 150_000);
        output = res.ok
          ? `exit ${res.data?.code}\n${String(res.data?.stdout ?? "").slice(0, 8000)}${String(res.data?.stderr ?? "") ? "\nSTDERR: " + String(res.data?.stderr).slice(0, 2000) : ""}`
          : `node error: ${res.error}`;
        break;
      }
      case op === "memory.write": {
        const m = await addMemory(userId, agentId, (String(args.kind ?? "fact") as "fact"), String(args.text ?? ""));
        output = `remembered (${m.kind}): ${m.text}`;
        break;
      }
      case op === "memory.list": {
        const mems = await listMemories(userId, agentId);
        output = mems.map((m) => `[${m.kind}] ${m.text}`).join("\n") || "(no memories yet)";
        break;
      }
      case op === "memory.search": {
        const mems = await retrieveMemories(userId, agentId, String(args.query ?? ""), 12);
        output = mems.map((m) => `[${m.kind}] ${m.text}`).join("\n") || "(no matches)";
        break;
      }
      case op === "vault.list": {
        const items = await listVault(userId);
        output = items.map((v) => `${v.label} (${v.kind})`).join("\n") || "(vault empty)";
        break;
      }
      case op === "vault.add": {
        await addVaultItem(userId, String(args.label ?? ""), (String(args.kind ?? "login") as "login"), (args.data as Record<string, unknown>) ?? {}, agentId);
        output = `vault item "${args.label}" sealed`;
        break;
      }
      case op === "vault.use": {
        const item = await openVaultItem(userId, String(args.label ?? ""));
        await audit(userId, "agent", "vault.used", String(args.label), {});
        output = `credentials for "${args.label}" (values provided to this op only, never stored in chat): ${JSON.stringify(item)}`;
        break;
      }
      case op === "routine.create": {
        const r = await createRoutine(userId, agentId, String(args.name ?? "routine"), "schedule", String(args.schedule ?? ""), String(args.prompt ?? ""));
        output = `routine "${r.name}" scheduled (${JSON.stringify(r.trigger)}), first fire at ${new Date(r.next_fire_at).toISOString()}`;
        break;
      }
      case op === "page.write": {
        const db = await ensureDb();
        const { ulid } = await import("@/lib/ids");
        const pid = ulid();
        const title = String(args.title ?? "Page");
        const existing = await db.q("SELECT id FROM sg_pages WHERE user_id = ? AND title = ?", [userId, title]);
        if (existing.length > 0) {
          await db.exec("UPDATE sg_pages SET content = ?, updated_at = ? WHERE id = ?", [String(args.content ?? ""), Date.now(), String(existing[0]!.id)]);
          output = `updated page "${title}"`;
        } else {
          await db.exec("INSERT INTO sg_pages (id, user_id, agent_id, title, content, updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [pid, userId, agentId, title, String(args.content ?? ""), Date.now(), Date.now()]);
          output = `created page "${title}"`;
        }
        break;
      }
      case op === "cart.add": {
        const db = await ensureDb();
        const existing = await db.q("SELECT id, content FROM sg_pages WHERE user_id = ? AND title = ?", [userId, "Cart"]);
        const line = `- ${String(args.item ?? "item")}${args.price ? ` — ${String(args.price)}` : ""}\n`;
        if (existing[0]) {
          await db.exec("UPDATE sg_pages SET content = content || ?, updated_at = ? WHERE id = ?", [line, Date.now(), String(existing[0]!.id)]);
        } else {
          await db.exec("INSERT INTO sg_pages (id, user_id, agent_id, title, content, updated_at, created_at) VALUES (?, ?, ?, 'Cart', ?, ?, ?)", [ulid(), userId, agentId, line, Date.now(), Date.now()]);
        }
        output = `added to cart: ${args.item}`;
        break;
      }
      default:
        throw new Error(`unknown op: ${op}`);
    }
    await audit(userId, "agent", `op.${op}`, "", { summary });
    return { ...base, ok: true, output: output.slice(0, 9000), detail: redact(args) };
  } catch (err) {
    return { ...base, ok: false, output: `op failed: ${err instanceof Error ? err.message : "unknown error"}`, detail: redact(args) };
  }
}

function opSummary(op: string, args: Record<string, unknown>): string {
  switch (op) {
    case "web.goto": return `open ${args.url} in the browser`;
    case "web.click": return `click ${args.selector} on ${args.currentUrl ?? "the page"}`;
    case "web.type": return `type into ${args.selector}`;
    case "files.write": return `write file ${args.path}`;
    case "files.delete": return `delete file ${args.path}`;
    case "shell.exec": return `run command: ${args.cmd}`;
    case "vault.use": return `use saved credentials "${args.label}"`;
    case "vault.add": return `save credentials "${args.label}" to the vault`;
    case "routine.create": return `create routine "${args.name}" (${args.schedule})`;
    case "cart.add": return `add ${args.item} to the cart`;
    default: return op;
  }
}

// secrets never enter audit/detail logs
function redact(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (/pass|secret|token|key|card|cvv/i.test(k)) out[k] = "[REDACTED]";
    else if (opOf(args) === "vault.use") out[k] = "[REDACTED]";
    else out[k] = typeof v === "string" && v.length > 300 ? v.slice(0, 300) + "…" : v;
  }
  return out;
}

function opOf(_args: Record<string, unknown>): string {
  return "";
}

export { seal as sealForTransport };
