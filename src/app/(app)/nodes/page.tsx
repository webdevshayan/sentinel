"use client";

import { useState } from "react";
import { api, useApi, Pill, Empty } from "@/components/ui";

interface NodeItem {
  id: string;
  name: string;
  kind: string;
  url: string;
  status: string;
  last_seen_at: number;
}
interface FileEntry {
  name: string;
  dir: boolean;
  size: number;
}

export default function Nodes() {
  const { data, reload } = useApi<{ nodes: NodeItem[]; fileTarget: { kind: string; label: string } }>("/api/nodes");
  const { data: files, reload: reloadFiles } = useApi<{ target: string; entries: FileEntry[] }>("/api/files");
  const [name, setName] = useState("");
  const [kind, setKind] = useState("vps");
  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [msg, setMsg] = useState("");
  const [filePath, setFilePath] = useState("notes/hello.txt");
  const [fileContent, setFileContent] = useState("written by sentinel");

  async function add() {
    setMsg("");
    try {
      const r = await api<{ health: { ok: boolean; error?: string } }>("/api/nodes", {
        method: "POST",
        body: JSON.stringify({ name, kind, url, secret }),
      });
      setMsg(r.health.ok ? "node registered and healthy — files can now live there" : `registered, but node not reachable: ${r.health.error}`);
      setName(""); setUrl(""); setSecret("");
      reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "failed");
    }
  }

  async function makeTarget(nodeId: string | null) {
    await api("/api/nodes", { method: "PATCH", body: JSON.stringify({ nodeId, makeFileTarget: true }) });
    reload();
    reloadFiles();
  }

  async function write() {
    await api("/api/files", {
      method: "POST",
      body: JSON.stringify({ path: filePath, contentB64: btoa(unescape(encodeURIComponent(fileContent))) }),
    });
    reloadFiles();
  }

  return (
    <div>
      <div className="topline">
        <h1>Your hardware</h1>
        <span className="kv">the agent&apos;s files live where you decide — VPS, Termux phone, or desktop</span>
      </div>

      <div className="card">
        <h3>Register a node</h3>
        <p className="kv" style={{ marginTop: 0 }}>
          Run <span className="mono">node-agent/node-agent.js</span> (zero dependencies) on the machine, then
          point Sentinel at it. See <span className="mono">node-agent/README.md</span>.
        </p>
        <div className="grid2">
          <div>
            <label>Name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="home-rack / pocket-termux / arch-box" />
            <label>Kind</label>
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="vps">VPS</option>
              <option value="termux">Termux phone</option>
              <option value="desktop">Desktop (Arch / any Linux)</option>
            </select>
            <label>Public URL</label>
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://my-node.example.com" />
            <label>NODE_SECRET (the value you started node-agent with)</label>
            <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} />
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn primary" disabled={!name || !url || !secret} onClick={add}>Register + verify</button>
            </div>
          </div>
          <div>
            <label>File storage target</label>
            <div className="card" style={{ margin: 0 }}>
              <div className="row spread">
                <span>
                  current: <strong>{data?.fileTarget?.label ?? "not set"}</strong>
                </span>
                <Pill status={data?.fileTarget?.kind === "node" ? "online" : "healthy"} />
              </div>
              <table className="list" style={{ marginTop: 8 }}>
                <tbody>
                  {(data?.nodes ?? []).map((n) => (
                    <tr key={n.id}>
                      <td>{n.name} <span className="pill">{n.kind}</span></td>
                      <td><Pill status={n.status} /></td>
                      <td className="muted">{n.last_seen_at ? new Date(n.last_seen_at).toLocaleString() : "never seen"}</td>
                      <td>
                        <div className="row">
                          <button className="btn small" onClick={() => makeTarget(n.id)}>files → here</button>
                          <button
                            className="btn small danger"
                            onClick={async () => {
                              await api("/api/nodes?nodeId=" + n.id, { method: "DELETE" });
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
              <button className="btn small" style={{ marginTop: 8 }} onClick={() => makeTarget(null)}>
                use managed blob instead
              </button>
            </div>
          </div>
        </div>
        {msg ? <p className="muted" style={{ fontSize: 13 }}>{msg}</p> : null}
      </div>

      <div className="card">
        <h3>Files</h3>
        <div className="row">
          <input style={{ width: 320 }} value={filePath} onChange={(e) => setFilePath(e.target.value)} placeholder="path/relative/to/root.txt" />
          <textarea value={fileContent} onChange={(e) => setFileContent(e.target.value)} rows={3} />
          <button className="btn" onClick={write}>write</button>
        </div>
        {files ? (
          <>
            <p className="kv">on {files.target}</p>
            {files.entries.length === 0 ? <Empty>No files yet.</Empty> : (
              <table className="list">
                <tbody>
                  {files.entries.map((f) => (
                    <tr key={f.name}>
                      <td className="mono">{f.name}</td>
                      <td className="muted">{f.size} B</td>
                      <td style={{ width: 60 }}>
                        <button
                          className="btn small danger"
                          onClick={async () => {
                            await api("/api/files?path=" + encodeURIComponent(f.name), { method: "DELETE" });
                            reloadFiles();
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
          </>
        ) : null}
      </div>
    </div>
  );
}
