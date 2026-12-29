"use client";
import { useEffect, useState } from "react";

export default function Dashboard() {
  const [presence, setPresence] = useState<any>(null);
  const [health, setHealth] = useState<any>(null);
  useEffect(() => {
    fetch("/api/health").then((r) => r.json()).then(setHealth).catch(() => {});
    fetch("/api/presence").then((r) => r.json()).then(setPresence).catch(() => {});
    const t = setInterval(() => fetch("/api/presence").then((r) => r.json()).then(setPresence).catch(() => {}), 15000);
    return () => clearInterval(t);
  }, []);
  const dot = (ok: boolean) => <span className={ok ? "ok" : "warn"}>{ok ? "●" : "◐"}</span>;
  return (
    <>
      <h1>Sentinel — your always-on agents</h1>
      <div className="grid">
        <div className="card"><div className="k">Brain</div><div className="v">{presence?.awake ? "awake" : "…"} {presence?.standby ? <span className="pill warn">standby</span> : null}</div></div>
        <div className="card"><div className="k">Memory</div><div className="v">{presence?.memory?.totalEvents ?? "—"} events · {presence?.memory?.coreFacts ?? "—"} facts</div></div>
        <div className="card"><div className="k">Database</div><div className="v">{health?.db === "turso" ? <span className="ok">turso</span> : health?.db === "file" ? "file (dev)" : <span className="warn">missing — set TURSO_DATABASE_URL</span>}</div></div>
        <div className="card"><div className="k">Files backend</div><div className="v">{health?.filesBackend ?? "—"}</div></div>
        <div className="card"><div className="k">AI providers</div><div className="v">{(health?.providers || []).filter((p: any) => p.keys > 0).map((p: any) => `${p.provider}(${p.keys})`).join(" ") || <span className="warn">none — add keys</span>}</div></div>
        <div className="card"><div className="k">Browser providers</div><div className="v">{(health?.browser || []).map((b: any) => `${b.provider}(${b.keys})`).join(" ") || <span className="warn">none configured</span>}</div></div>
        <div className="card"><div className="k">Skills (tstack pack)</div><div className="v">{presence?.skills ?? "—"}</div></div>
        <div className="card"><div className="k">Jobs</div><div className="v">{presence?.jobs?.queued ?? 0} queued · {presence?.jobs?.running ?? 0} running</div></div>
      </div>
      <h2>Agents</h2>
      <div className="card">
        {presence?.agents?.length
          ? presence.agents.map((a: any) => <div key={a.id} className="row" style={{ justifyContent: "space-between" }}><span><b>{a.name}</b> <span className="k">{a.role}</span></span><a className="btn" href={`/chat?agent=${a.id}`}>chat</a></div>)
          : <span className="k">no agents yet — POST /api/agents or chat as "main"</span>}
      </div>
      <h2>Pulse</h2>
      <div className="card">
        The heartbeat (GitHub Actions, every 15 min) + Vercel cron keep agents alive 24/7: they process chat jobs, wake self-invocations, run due routines, and review whether to reach out. This page re-checks presence every 15s. {dot(Boolean(presence?.awake))}
      </div>
    </>
  );
}
