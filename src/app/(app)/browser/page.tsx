"use client";

import { useState } from "react";
import { api, useApi, Pill, Empty } from "@/components/ui";

interface BProvider {
  id: string;
  name: string;
  kind: string;
  base_url: string;
  keys: { id: string; label: string; status: string; limited_until: number }[];
}

export default function BrowserKeys() {
  const { data, reload } = useApi<{ providers: BProvider[] }>("/api/browser");
  const [name, setName] = useState("Browserbase");
  const [kind, setKind] = useState("browserbase");
  const [baseUrl, setBaseUrl] = useState("");
  const [selProvider, setSelProvider] = useState("");
  const [keyLabel, setKeyLabel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [projectId, setProjectId] = useState("");
  const [msg, setMsg] = useState("");

  async function addProvider() {
    setMsg("");
    try {
      await api("/api/browser", { method: "POST", body: JSON.stringify({ name, kind, baseUrl: baseUrl || undefined }) });
      reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "failed");
    }
  }

  async function addKey() {
    setMsg("");
    try {
      await api("/api/browser", { method: "POST", body: JSON.stringify({ providerId: selProvider, keyLabel, apiKey, projectId }) });
      setApiKey(""); setProjectId("");
      reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "failed");
    }
  }

  return (
    <div>
      <div className="topline">
        <h1>Browser keys</h1>
        <span className="kv">browser use runs on hosted browsers — same multi-key pool, same zero-delay rules</span>
      </div>

      <div className="card">
        <h3>Add a provider</h3>
        <div className="grid2">
          <div>
            <label>Kind</label>
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="browserbase">Browserbase (hosted cloud browsers)</option>
              <option value="cdp">Raw CDP endpoint (browserless.io, your own node, …)</option>
            </select>
            <label>Name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} />
            {kind === "cdp" ? (
              <>
                <label>CDP endpoint</label>
                <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="wss://…/devtools/browser/…" />
              </>
            ) : null}
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn primary" onClick={addProvider} disabled={!name}>Add provider</button>
            </div>
          </div>
          <div>
            <label>…then attach keys (each account = its own quota)</label>
            <select value={selProvider} onChange={(e) => setSelProvider(e.target.value)}>
              <option value="">— pick a provider —</option>
              {(data?.providers ?? []).map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <label>Label</label>
            <input value={keyLabel} onChange={(e) => setKeyLabel(e.target.value)} placeholder="account-1" />
            <label>API key</label>
            <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
            <label>Project ID (Browserbase)</label>
            <input value={projectId} onChange={(e) => setProjectId(e.target.value)} />
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn primary" disabled={!selProvider || !apiKey} onClick={addKey}>Add key</button>
            </div>
          </div>
        </div>
        {msg ? <p className="muted" style={{ fontSize: 13 }}>{msg}</p> : null}
        <p className="kv" style={{ marginTop: 10 }}>
          Multiple keys are round-robined by health; a 429 marks only that account as limited and the next
          healthy one serves the request instantly.
        </p>
      </div>

      {(data?.providers ?? []).map((p) => (
        <div className="card" key={p.id}>
          <strong>{p.name}</strong> <span className="pill">{p.kind}</span>
          <table className="list" style={{ marginTop: 8 }}>
            <tbody>
              {p.keys.map((k) => (
                <tr key={k.id}>
                  <td>{k.label || k.id.slice(0, 10)}</td>
                  <td><Pill status={k.status} /></td>
                  <td>
                    <button
                      className="btn small danger"
                      onClick={async () => {
                        await api("/api/browser?keyId=" + k.id, { method: "DELETE" });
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
        </div>
      ))}
      {(data?.providers ?? []).length === 0 ? <Empty>Without a browser provider, agents fall back to http-only page fetches (no JS, no sign-ins).</Empty> : null}
    </div>
  );
}
