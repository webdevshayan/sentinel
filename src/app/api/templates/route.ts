// Templates — share an agent's recipe (job + memories + routines) without
// chats, logins, files, or the creator's computer. Public catalog + one-click
// instantiate.
import { requireUser } from "@/lib/auth";
import { handleRoute, readJsonBody, errorResponse, jsonResponse, HttpError } from "@/lib/http";
import { ensureDb } from "@/lib/db";
import { ulid } from "@/lib/ids";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

interface Recipe {
  name: string;
  job: string;
  memories: { kind: string; text: string }[];
  routines: { name: string; trigger: string; schedule: string; prompt: string }[];
}

export async function GET(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const db = await ensureDb();
    const rows = await db.q("SELECT id, name, description, installs, created_at FROM sg_templates WHERE public = 1 ORDER BY installs DESC, created_at DESC LIMIT 100");
    return jsonResponse({
      templates: rows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        description: String(r.description),
        installs: Number(r.installs),
        created_at: Number(r.created_at),
      })),
    });
  });
}

export async function POST(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const body = await readJsonBody<{ agentId?: string; description?: string }>(request);
    const agentId = String(body.agentId ?? "");
    const db = await ensureDb();
    const agentRows = await db.q("SELECT * FROM sg_agents WHERE id = ? AND user_id = ?", [agentId, user.id]);
    const agent = agentRows[0];
    if (!agent) throw new HttpError(404, "agent not found");
    const memoryRows = await db.q("SELECT kind, text FROM sg_memories WHERE agent_id = ?", [agentId]);
    const routineRows = await db.q("SELECT name, trigger_kind, trigger_json, prompt FROM sg_routines WHERE agent_id = ?", [agentId]);
    const recipe: Recipe = {
      name: String(agent.name),
      job: String(agent.job),
      memories: memoryRows.map((m) => ({ kind: String(m.kind), text: String(m.text) })),
      routines: routineRows.map((r) => ({
        name: String(r.name),
        trigger: String(r.trigger_kind),
        schedule: String(r.trigger_kind) === "schedule" ? JSON.stringify(JSON.parse(String(r.trigger_json))) : "",
        prompt: String(r.prompt),
      })),
    };
    const id = ulid();
    await db.exec(
      "INSERT INTO sg_templates (id, creator_user_id, name, description, recipe, public, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)",
      [id, user.id, String(agent.name), String(body.description ?? ""), JSON.stringify(recipe), Date.now()],
    );
    await audit(user.id, "user", "template.create", id, { name: String(agent.name) });
    return jsonResponse({ template: { id, name: String(agent.name) } }, 201);
  });
}

// instantiate a template into a fresh agent
export async function PUT(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const body = await readJsonBody<{ templateId?: string }>(request);
    const templateId = String(body.templateId ?? "");
    const db = await ensureDb();
    const rows = await db.q("SELECT * FROM sg_templates WHERE id = ? AND public = 1", [templateId]);
    const tpl = rows[0];
    if (!tpl) throw new HttpError(404, "template not found");
    const recipe = JSON.parse(String(tpl.recipe)) as Recipe;
    const agentId = ulid();
    await db.exec(
      "INSERT INTO sg_agents (id, user_id, name, job, section, is_primary, ord, created_at) VALUES (?, ?, ?, ?, 'main', 0, ?, ?)",
      [agentId, user.id, recipe.name, recipe.job, Date.now(), Date.now()],
    );
    for (const m of recipe.memories) {
      await db.exec("INSERT INTO sg_memories (id, user_id, agent_id, kind, text, created_at) VALUES (?, ?, ?, ?, ?, ?)", [ulid(), user.id, agentId, m.kind, m.text, Date.now()]);
    }
    for (const r of recipe.routines) {
      await db.exec(
        "INSERT INTO sg_routines (id, user_id, agent_id, name, trigger_kind, trigger_json, prompt, enabled, webhook_token, next_fire_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, '', ?, ?)",
        [ulid(), user.id, agentId, r.name, "schedule", r.schedule.startsWith("{") ? r.schedule : "{}", r.prompt, Date.now() + 300_000, Date.now()],
      );
    }
    await db.exec("UPDATE sg_templates SET installs = installs + 1 WHERE id = ?", [templateId]);
    await audit(user.id, "user", "template.instantiate", templateId, { agentId });
    return jsonResponse({ agentId, name: recipe.name }, 201);
  });
}
