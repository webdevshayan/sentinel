let BASE = "";
let COOKIE = "";

export function setServer(url) {
  BASE = String(url || "").trim().replace(/\/+$/, "");
}
export function setCookie(c) {
  COOKIE = c || "";
}
export function getCookie() {
  return COOKIE;
}

export async function req(path, opts = {}) {
  const headers = { "content-type": "application/json", ...(opts.headers || {}) };
  if (COOKIE) headers.cookie = COOKIE;
  const res = await fetch(BASE + path, { ...opts, headers });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  if (!res.ok) throw new Error((json && json.error) || "HTTP " + res.status);
  return json;
}

const strip = (u) => String(u || "").trim().replace(/\/+$/, "");

async function parseRes(res) {
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  if (!res.ok) throw new Error((json && json.error) || "HTTP " + res.status);
  return json;
}

async function auth(base, mode, email, password) {
  const res = await fetch(strip(base) + "/api/auth?mode=" + mode, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const json = await parseRes(res);
  const raw = res.headers.get("set-cookie") || "";
  const m = raw.match(/sentinel_session=([^;]+)/);
  if (m) COOKIE = m[1];
  BASE = strip(base);
  return json;
}

export const login = (base, email, password) => auth(base, "login", email, password);
export const register = (base, email, password) => auth(base, "register", email, password);
export const agents = () => req("/api/agents");
export const createAgent = (name, job) => req("/api/agents", { method: "POST", body: JSON.stringify({ name, job }) });
export const messages = (agentId) => req(`/api/agents/${agentId}/messages?after=0`);
export async function chat(agentId, message) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 120000); // server may plan for up to 120s
  try {
    return await req(`/api/agents/${agentId}/chat`, { method: "POST", body: JSON.stringify({ message }), signal: ac.signal });
  } finally { clearTimeout(timer); }
}
export const approve = (id, decision) => req("/api/approvals", { method: "POST", body: JSON.stringify({ id, decision }) });
export const routines = () => req("/api/routines");
export const toggleRoutine = (id, enabled) => req(`/api/routines/${id}`, { method: "PATCH", body: JSON.stringify({ enabled }) });
export const runs = () => req("/api/runs");
export const vault = () => req("/api/vault");
export async function health(base) {
  const res = await fetch(strip(base) + "/api/health"); // no cookie needed
  return parseRes(res);
}
