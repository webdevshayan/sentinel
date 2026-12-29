"use client";

import { useState } from "react";
import { api, useApi, Pill, Empty } from "@/components/ui";

interface Provider {
  id: string;
  name: string;
  base_url: string;
  model: string;
  keys: { id: string; label: string; status: string; limited_until: number; last_used_at: number }[];
}

export default function Keys() {
  const { data, reload } = useApi<{ providers: Provider[] }>("/api/providers");
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [selProvider, setSelProvider] = useState("");
  const [keyLabel, setKeyLabel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  async function addProvider() {
    setBusy(true);
    setMsg("");
    try {
      await api("/api/providers", { method: "POST", body: JSON.stringify({ name, baseUrl, model }) });
      setName(""); setBaseUrl(""); setModel("");
      reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "failed");
    } finally { setBusy(false); }
  }

  async function addKey() {
    setBusy(true);
    setMsg("");
    try {
      await api("/api/providers", { method: "POST", body: JSON.stringify({ providerId: selProvider, keyLabel, apiKey }) });
      setKeyLabel(""); setApiKey("");
      reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "failed");
    } finally { setBusy(false); }
  }

  async function probe(id: string) {
    setMsg("probing…");
    try {
      const r = await api<{ ok: boolean; message: string }>(`/api/keys/${id}/probe`, { method: "POST" });
      setMsg(r.ok ? "probe ok — key healthy" : `probe: ${r.message}`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "probe failed");
    }
    reload();
  }

  return (
    <div>
      <div className="topline">
        <h1>AI providers &amp; keys</h1>
        <span className="kv">OpenAI-compatible endpoints · unlimited keys · zero-delay selection</span>
      </div>

      <div className="card">
        <h3>Add a provider</h3>
        <div className="grid2">
          <div>
            <label>Name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Grok / OpenRouter / self-hosted vLLM" />
            <label>Base URL</label>
            <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.grok.com/v1" />
            <label>Model</label>
            <input value={model} onChange={(e) => setModel(e.target.value)} placeholder="grok-4.7 / your model id" />
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn primary" disabled={busy || !name || !baseUrl || !model} onClick={addProvider}>Add provider</button>
            </div>
          </div>
          <div>
            <label>…then attach keys (as many accounts as you have)</label>
            <select value={selProvider} onChange={(e) => setSelProvider(e.target.value)}>
              <option value="">— pick a provider —</option>
              {(data?.providers ?? []).map((p) => (
                <option key={p.id} value={p.id}>{p.name} ({p.model})</option>
              ))}
            </select>
            <label>Label (optional)</label>
            <input value={keyLabel} onChange={(e) => setKeyLabel(e.target.value)} placeholder="personal / work / burner-2" />
            <label>API key</label>
            <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="sk-…" />
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn primary" disabled={busy || !selProvider || !apiKey} onClick={addKey}>Add key</button>
            </div>
          </div>
        </div>
        {msg ? <p className="muted" style={{ fontSize: 13 }}>{msg}</p> : null}
      </div>

      {(data?.providers ?? []).length === 0 ? <Empty>No providers yet — the agents have no brain until you add one.</Empty> : null}
      {(data?.providers ?? []).map((p) => (
        <div className="card" key={p.id}>
          <div className="row spread">
            <div>
              <strong>{p.name}</strong> <span className="muted mono">{p.model}</span>
              <div className="kv mono">{p.base_url}</div>
            </div>
            <button
              className="btn small danger"
              onClick={async () => {
                if (!confirm("Delete provider and all its keys?")) return;
                await api("/api/providers?providerId=" + p.id, { method: "DELETE" });
                reload();
              }}
            >
              delete
            </button>
          </div>
          <table className="list" style={{ marginTop: 8 }}>
            <thead>
              <tr><th>Key</th><th>Health</th><th>Last used</th><th></th></tr>
            </thead>
            <tbody>
              {p.keys.map((k) => (
                <tr key={k.id}>
                  <td>{k.label || k.id.slice(0, 10)}</td>
                  <td>
                    <Pill status={k.status} />
                    {k.status === "limited" && k.limited_until > Date.now() ? (
                      <span className="muted"> until {new Date(k.limited_until).toLocaleTimeString()}</span>
                    ) : null}
                  </td>
                  <td className="muted">{k.last_used_at ? new Date(k.last_used_at).toLocaleString() : "never"}</td>
                  <td>
                    <div className="row">
                      <button className="btn small" onClick={() => probe(k.id)}>probe</button>
                      <button
                        className="btn small danger"
                        onClick={async () => {
                          await api(`/api/keys/${k.id}`, { method: "DELETE" });
                          reload();
                        }}
                      >
                        ×
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
