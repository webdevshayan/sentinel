import { requireUser } from "@/lib/auth";
import { handleRoute, readJsonBody, errorResponse, jsonResponse } from "@/lib/http";
import { listNodes, addNode, deleteNode, nodeCall } from "@/lib/nodes";
import { setFileTarget, getFileTarget } from "@/lib/files";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const [nodes, target] = await Promise.all([listNodes(user.id), getFileTarget(user.id)]);
    return jsonResponse({ nodes, fileTarget: target });
  });
}

export async function POST(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const body = await readJsonBody<{ name?: string; kind?: string; url?: string; secret?: string; verifyOnly?: boolean; nodeId?: string; makeFileTarget?: boolean }>(request);

    // register a new node
    const name = String(body.name ?? "").trim();
    const url = String(body.url ?? "").trim();
    const secret = String(body.secret ?? "").trim();
    const kind = (["vps", "termux", "desktop"].includes(String(body.kind)) ? String(body.kind) : "vps") as "vps";
    if (!name || !/^https?:\/\//.test(url) || !secret) {
      return errorResponse("name, https URL and node secret are required (the secret is the NODE_SECRET you run node-agent with)");
    }
    const node = await addNode(user.id, name, kind, url, secret);
    // immediate verification
    const health = await nodeCall(user.id, node.id, "/health", {}, 10_000);
    if (body.makeFileTarget) await setFileTarget(user.id, node.id);
    await audit(user.id, "user", "node.add", node.id, { name, kind });
    return jsonResponse({ node, health }, 201);
  });
}

export async function PATCH(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const body = await readJsonBody<{ nodeId?: string; makeFileTarget?: boolean }>(request);
    if (body.makeFileTarget !== undefined && body.nodeId) {
      await setFileTarget(user.id, body.makeFileTarget ? String(body.nodeId) : null);
      return jsonResponse({ ok: true, fileTarget: await getFileTarget(user.id) });
    }
    return errorResponse("nothing to do");
  });
}

export async function DELETE(request: Request): Promise<Response> {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const url = new URL(request.url);
    const nodeId = url.searchParams.get("nodeId");
    if (!nodeId) return errorResponse("nodeId required");
    await deleteNode(user.id, nodeId);
    await audit(user.id, "user", "node.delete", nodeId, {});
    return jsonResponse({ ok: true });
  });
}
