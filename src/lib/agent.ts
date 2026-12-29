// The agent loop — the "always-on teammate". System identity from the agent's
// name/job, durable memory retrieval on every turn, tool use over
// computer.executeOp, Auto Review on sensitive actions, approval cards when
// consent is required. No model picker: the account's provider pool decides.
import { ensureDb } from "@/lib/db";
import { ulid } from "@/lib/ids";
import { chat, recordUsage, type ChatMessage, type Tool } from "@/lib/llm";
import { executeOp, classifyRisk } from "@/lib/computer";
import { retrieveMemories } from "@/lib/memory";
import { autoReview, createPendingApproval, ruleFor, type RiskLevel } from "@/lib/approvals";
import { audit } from "@/lib/audit";

export interface AgentRow {
  id: string;
  user_id: string;
  name: string;
  job: string;
  is_primary: number;
}

export interface Card {
  type: "approval" | "info" | "cart" | "page";
  op: string;
  summary: string;
  approvalId?: string;
  detail?: Record<string, unknown>;
}

const TOOLS: Tool[] = [
  { type: "function", function: { name: "web.goto", description: "Navigate the browser to a URL and return the readable page text.", parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] } } },
  { type: "function", function: { name: "web.extract", description: "Extract readable text of the current page.", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "web.click", description: "Click an element by CSS selector on the current page.", parameters: { type: "object", properties: { selector: { type: "string" } }, required: ["selector"] } } },
  { type: "function", function: { name: "web.type", description: "Type text into an input (CSS selector).", parameters: { type: "object", properties: { selector: { type: "string" }, text: { type: "string" } }, required: ["selector", "text"] } } },
  { type: "function", function: { name: "web.screenshot", description: "Capture a screenshot of the current page into files.", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "files.list", description: "List files in the account's storage (own node or blob).", parameters: { type: "object", properties: { path: { type: "string" } } } } },
  { type: "function", function: { name: "files.read", description: "Read a file from storage.", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } } },
  { type: "function", function: { name: "files.write", description: "Write (or overwrite) a file in storage. Content is plain text.", parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] } } },
  { type: "function", function: { name: "files.delete", description: "Delete a file from storage.", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } } },
  { type: "function", function: { name: "shell.exec", description: "Run a shell command on the user's registered node (VPS/Termux/desktop).", parameters: { type: "object", properties: { cmd: { type: "string" }, timeoutMs: { type: "number" } }, required: ["cmd"] } } },
  { type: "function", function: { name: "memory.write", description: "Persist a durable memory for this agent (fact/preference/process/goal).", parameters: { type: "object", properties: { kind: { type: "string", enum: ["fact", "preference", "process", "goal"] }, text: { type: "string" } }, required: ["kind", "text"] } } },
  { type: "function", function: { name: "memory.search", description: "Search this agent's durable memories.", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } } },
  { type: "function", function: { name: "vault.list", description: "List vault labels (logins, cards, contacts) — never values.", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "vault.add", description: "Save new credentials into the vault (sealed).", parameters: { type: "object", properties: { label: { type: "string" }, kind: { type: "string", enum: ["login", "card", "contact", "note"] }, data: { type: "object", description: "e.g. {username, password} or {number, exp, cvv} or {name, email}" }, required_keys: { type: "string" } }, required: ["label", "kind", "data"] } } },
  { type: "function", function: { name: "vault.use", description: "Use saved credentials for a sign-in action (values are consumed this op only).", parameters: { type: "object", properties: { label: { type: "string" } }, required: ["label"] } } },
  { type: "function", function: { name: "routine.create", description: "Schedule recurring work. Natural language, min interval 5 minutes.", parameters: { type: "object", properties: { name: { type: "string" }, schedule: { type: "string", description: 'e.g. "every weekday at 8am", "every 2 hours"' }, prompt: { type: "string" } }, required: ["name", "schedule", "prompt"] } } },
  { type: "function", function: { name: "page.write", description: "Create or update a workspace page (documents, reports, presentations).", parameters: { type: "object", properties: { title: { type: "string" }, content: { type: "string" } }, required: ["title", "content"] } } },
  { type: "function", function: { name: "cart.add", description: "Add an item to the shared cart page.", parameters: { type: "object", properties: { item: { type: "string" }, price: { type: "string" } }, required: ["item"] } } },
];

function systemPrompt(agent: AgentRow, memoryBlock: string): string {
  return [
    `You are ${agent.name}${agent.is_primary === 1 ? " — the Primary agent coordinating the account's other agents" : ""}.`,
    agent.job ? `Your job: ${agent.job}.` : "",
    "You are an always-on teammate: you do real work with real tools (browser, files, shell on the user's own hardware, memory, vault, routines), not just advice.",
    "Rules: (1) consent-first — the runtime blocks sensitive actions and creates approval cards; tell the user what needs their approval, in plain language. (2) Learn as you work: persist facts, preferences, processes and goals with memory.write so future sessions improve. (3) Your files live where the user chose (their VPS, Termux phone, or desktop) — never claim to store anything locally. (4) Long-form deliverables (reports, presentations) go to pages via page.write. (5) Be concrete: run the tool, then report the actual result.",
    memoryBlock ? `\nDurable memory about this user (retrieved for this turn):\n${memoryBlock}` : "",
  ].filter(Boolean).join("\n");
}

export interface TurnResult {
  reply: string;
  cards: Card[];
  pendingApprovalIds: string[];
  usage: { tokens_in: number; tokens_out: number };
  ms: number;
}

export async function runTurn(
  agent: AgentRow,
  userId: string,
  history: ChatMessage[],
  userMessage: string,
  opts: { cdpUrl?: string; runId?: string } = {},
): Promise<TurnResult> {
  const db = await ensureDb();
  const memories = await retrieveMemories(userId, agent.id, userMessage);
  const memoryBlock = memories.map((m) => `- [${m.kind}] ${m.text}`).join("\n");

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt(agent, memoryBlock) },
    ...history.slice(-24),
    { role: "user", content: userMessage },
  ];

  const cards: Card[] = [];
  const pendingApprovalIds: string[] = [];
  const started = Date.now();
  let totalIn = 0;
  let totalOut = 0;
  let reply = "";
  const MAX_STEPS = 6;

  for (let step = 0; step < MAX_STEPS; step++) {
    const res = await chat(userId, messages, { tools: TOOLS });
    totalIn += res.usage.tokens_in;
    totalOut += res.usage.tokens_out;

    if (res.tool_calls.length === 0) {
      reply = res.content;
      break;
    }
    messages.push({ role: "assistant", content: res.content || "", tool_calls: res.tool_calls });
    let blocked = false;

    for (const tc of res.tool_calls) {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(tc.arguments || "{}") as Record<string, unknown>;
      } catch {
        args = {};
      }

      // Auto Review — independent classification before execution.
      let risk: RiskLevel = "low";
      if ("web.screenshot web.goto web.extract web.click web.type files.list files.read files.write files.delete shell.exec memory.write memory.list memory.search vault.list vault.add vault.use routine.create page.write cart.add".split(" ").includes(tc.name)) {
        risk = await classifyRisk(tc.name, args);
        if (risk === "high" && (await ruleFor(userId, tc.name)) !== "always_allow") {
          const summary = opSummaryOf(tc.name, args);
          const approvalId = await createPendingApproval(userId, agent.id, {
            op: tc.name,
            summary,
            detail: args,
            risk: await autoReview(userId, summary, risk, (p) =>
              chat(userId, [{ role: "user", content: p }], { timeoutMs: 20_000 }).then((r) => r.content),
            ),
            runId: opts.runId,
          });
          pendingApprovalIds.push(approvalId);
          cards.push({ type: "approval", op: tc.name, summary, approvalId, detail: args });
          messages.push({ role: "tool", tool_call_id: tc.id, content: "BLOCKED_FOR_APPROVAL: approval card created for the user." });
          blocked = true;
          continue;
        }
      }

      const result = await executeOp(userId, agent.id, tc.name, args, opts);
      messages.push({ role: "tool", tool_call_id: tc.id, content: result.output.slice(0, 8000) });
      if (result.output.startsWith("BLOCKED_FOR_APPROVAL")) blocked = true;
    }

    if (blocked) {
      reply =
        (res.content ? res.content + "\n\n" : "") +
        "I paused here because this action needs your approval — decide on the approval card above and I'll continue.";
      break;
    }
  }

  if (!reply) reply = "(no output — tool steps consumed the turn; check run history)";

  await recordUsage(userId, "", "", totalIn, totalOut, Date.now() - started);
  await audit(userId, "agent", "turn", agent.id, { tokens_in: totalIn, tokens_out: totalOut, ms: Date.now() - started });
  void db;
  return { reply, cards, pendingApprovalIds, usage: { tokens_in: totalIn, tokens_out: totalOut }, ms: Date.now() - started };
}

function opSummaryOf(op: string, args: Record<string, unknown>): string {
  switch (op) {
    case "web.goto": return `open ${args.url} in the browser`;
    case "web.click": return `click ${args.selector}`;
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

export async function saveMessage(userId: string, agentId: string, role: "user" | "agent", content: string, cards: Card[] = []): Promise<string> {
  const db = await ensureDb();
  const id = ulid();
  await db.exec(
    "INSERT INTO sg_messages (id, user_id, agent_id, role, content, cards, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [id, userId, agentId, role, content, JSON.stringify(cards), Date.now()],
  );
  return id;
}

export async function loadHistory(userId: string, agentId: string, limit = 40): Promise<ChatMessage[]> {
  const db = await ensureDb();
  const rows = await db.q(
    "SELECT role, content FROM sg_messages WHERE user_id = ? AND agent_id = ? ORDER BY created_at DESC LIMIT ?",
    [userId, agentId, limit],
  );
  return rows
    .reverse()
    .map((r) => ({ role: String(r.role) === "user" ? ("user" as const) : ("assistant" as const), content: String(r.content) }));
}
