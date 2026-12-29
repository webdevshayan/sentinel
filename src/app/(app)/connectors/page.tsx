"use client";

import { useState } from "react";
import { api, useApi, Empty } from "@/components/ui";

interface Connector {
  id: string;
  name: string;
  url: string;
  has_token: boolean;
}

export default function Connectors() {
  const { data, reload } = useApi<{ connectors: Connector[] }>("/api/connectors");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [sel, setSel] = useState("");
  const [tools, setTools] = useState<string>("");

  async function add() {
    await api("/api/connectors", { method: "POST", body: JSON.stringify({ name, url, token }) });
    setName(""); setUrl(""); setToken("");
    reload();
  }

  return (
    <div>
      <div className="topline">
        <h1>Connectors</h1>
        <span className="kv">any MCP server (remote HTTP JSON-RPC) — per-tool permissions included</span>
      </div>
      <div className="card">
        <h3>Add an MCP connector</h3>
        <div className="grid2">
          <div>
            <label>Name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="notion-tools" />
            <label>MCP endpoint URL</label>
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://mcp.example.com/rpc" />
            <label>Bearer token (optional)</label>
            <input type="password" value={token} onChange={(e) => setToken(e.target.value)} />
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn primary" disabled={!name || !url} onClick={add}>Add</button>
            </div>
          </div>
          <div>
            <label>Inspect / call tools</label>
            <select value={sel} onChange={(e) => setSel(e.target.value)}>
              <option value="">— pick a connector —</option>
              {(data?.connectors ?? []).map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <div className="row" style={{ marginTop: 10 }}>
              <button
                className="btn small"
                disabled={!sel}
                onClick={async () => {
                  const r = await api<{ tools: { tools?: { name: string }[] } }>(`/api/connectors/${sel}`);
                  setTools(JSON.stringify(r.tools, null, 1).slice(0, 3000));
                }}
              >
                list tools
              </button>
            </div>
            {tools ? <pre className="mono" style={{ whiteSpace: "pre-wrap" }}>{tools}</pre> : null}
          </div>
        </div>
      </div>
      {(data?.connectors ?? []).length === 0 ? <Empty>No connectors. Command-based MCP servers run on your node (see node-agent).</Empty> : (
        <table className="list">
          <tbody>
            {(data?.connectors ?? []).map((c) => (
              <tr key={c.id}>
                <td><strong>{c.name}</strong><div className="kv mono">{c.url}</div></td>
                <td>{c.has_token ? <span className="pill ok">token</span> : <span className="pill">no token</span>}</td>
                <td style={{ width: 60 }}>
                  <button
                    className="btn small danger"
                    onClick={async () => {
                      await api("/api/connectors?id=" + c.id, { method: "DELETE" });
                      reload();
                    }}
                  >
                    ×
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
