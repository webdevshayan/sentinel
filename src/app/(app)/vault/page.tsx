"use client";

import { useState } from "react";
import { api, useApi, Empty } from "@/components/ui";

interface VaultRow {
  id: string;
  label: string;
  kind: string;
}

export default function Vault() {
  const { data, reload } = useApi<{ items: VaultRow[] }>("/api/vault");
  const [label, setLabel] = useState("");
  const [kind, setKind] = useState("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState("");

  async function add() {
    setMsg("");
    try {
      await api("/api/vault", { method: "POST", body: JSON.stringify({ label, kind, data: { username, password } }) });
      setLabel(""); setUsername(""); setPassword("");
      reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "failed");
    }
  }

  return (
    <div>
      <div className="topline">
        <h1>Vault</h1>
        <span className="kv">sealed with AES-256-GCM · values never leave the server; agents see labels only</span>
      </div>
      <div className="card">
        <h3>Seal a login</h3>
        <div className="grid2">
          <div>
            <label>Label</label>
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="github-work" />
            <label>Kind</label>
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="login">login</option>
              <option value="card">card</option>
              <option value="contact">contact</option>
              <option value="note">note</option>
            </select>
          </div>
          <div>
            <label>Username / number</label>
            <input value={username} onChange={(e) => setUsername(e.target.value)} />
            <label>Password / secret</label>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn primary" disabled={!label || !password} onClick={add}>Seal it</button>
        </div>
        {msg ? <p className="bad" style={{ fontSize: 13 }}>{msg}</p> : null}
      </div>
      {(data?.items ?? []).length === 0 ? <Empty>Vault empty. Agents request credentials per-action — each use is audited.</Empty> : (
        <table className="list">
          <tbody>
            {(data?.items ?? []).map((v) => (
              <tr key={v.id}>
                <td><strong>{v.label}</strong></td>
                <td><span className="pill">{v.kind}</span></td>
                <td style={{ width: 60 }}>
                  <button
                    className="btn small danger"
                    onClick={async () => {
                      await api("/api/vault?id=" + v.id, { method: "DELETE" });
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
