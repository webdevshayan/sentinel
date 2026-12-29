"use client";

import { useState } from "react";
import { api, useApi, Empty } from "@/components/ui";

interface TemplateRow {
  id: string;
  name: string;
  description: string;
  installs: number;
}
interface AgentRow {
  id: string;
  name: string;
}

export default function Templates() {
  const { data, reload } = useApi<{ templates: TemplateRow[] }>("/api/templates");
  const { data: agents } = useApi<{ agents: AgentRow[] }>("/api/agents");
  const [agentId, setAgentId] = useState("");
  const [description, setDescription] = useState("");
  const [msg, setMsg] = useState("");

  return (
    <div>
      <div className="topline">
        <h1>Templates</h1>
        <span className="kv">share the recipe (job, memories, routines) — never chats, logins, or files</span>
      </div>
      <div className="card">
        <h3>Publish an agent as a template</h3>
        <div className="row">
          <select value={agentId} onChange={(e) => setAgentId(e.target.value)} style={{ width: 220 }}>
            <option value="">— pick an agent —</option>
            {(agents?.agents ?? []).map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
          <input style={{ width: 300 }} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="what it's good at" />
          <button
            className="btn primary"
            disabled={!agentId}
            onClick={async () => {
              await api("/api/templates", { method: "POST", body: JSON.stringify({ agentId, description }) });
              setDescription("");
              reload();
            }}
          >
            publish
          </button>
        </div>
        {msg ? <p className="muted" style={{ fontSize: 13 }}>{msg}</p> : null}
      </div>
      {(data?.templates ?? []).length === 0 ? <Empty>The public catalog is empty — publish the first one.</Empty> : (
        <table className="list">
          <thead><tr><th>Template</th><th>Installs</th><th></th></tr></thead>
          <tbody>
            {(data?.templates ?? []).map((t) => (
              <tr key={t.id}>
                <td><strong>{t.name}</strong><div className="muted" style={{ fontSize: 13 }}>{t.description}</div></td>
                <td className="muted">{t.installs}</td>
                <td style={{ width: 110 }}>
                  <button
                    className="btn small primary"
                    onClick={async () => {
                      await api("/api/templates", { method: "PUT", body: JSON.stringify({ templateId: t.id }) });
                      location.href = "/app";
                    }}
                  >
                    install
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
