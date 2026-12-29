"use client";
import { useEffect, useState } from "react";

export default function Vault() {
  const [list, setList] = useState<any[]>([]);
  const [label, setLabel] = useState("");
  const [value, setValue] = useState("");
  const [ttl, setTtl] = useState("300");
  const load = () => fetch("/api/vault").then((r) => r.json()).then((d) => setList(d.entries || [])).catch(() => {});
  useEffect(() => { load(); }, []);
  async function hand() {
    if (!label.trim() || !value.trim()) return;
    await fetch("/api/vault", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ label, value, ttlSeconds: Number(ttl) }) });
    setValue(""); load();
  }
  async function remove(l: string) { await fetch(`/api/vault/${l}`, { method: "DELETE" }); load(); }
  return (
    <>
      <h1>Vault — hand a secret he can USE but never read</h1>
      <div className="card">Sealed with AES-256-GCM, TTL-bounded, one-time-consume by default. The raw value is never returned by any endpoint, never logged, never in the agent's context — he only ever knows the label, and the browser fills it straight into a focused input.</div>
      <div className="card">
        <div className="row" style={{ marginBottom: 8 }}><input placeholder="label (e.g. gmail-login)" value={label} onChange={(e) => setLabel(e.target.value)} /><input placeholder="ttl seconds" value={ttl} onChange={(e) => setTtl(e.target.value)} style={{ width: 120 }} /></div>
        <input type="password" placeholder="secret — never stored in plaintext anywhere" value={value} onChange={(e) => setValue(e.target.value)} />
        <div style={{ marginTop: 8 }}><button onClick={hand}>hand to the agent</button></div>
      </div>
      {list.map((e) => (
        <div key={e.label} className="card row" style={{ justifyContent: "space-between" }}>
          <span><b>{e.label}</b> <span className="pill">expires {new Date(e.expires_at).toLocaleTimeString()}</span> {e.one_time ? <span className="pill">one-time</span> : null}</span>
          <button onClick={() => remove(e.label)}>revoke</button>
        </div>
      ))}
      {list.length === 0 && <div className="card k">nothing in the vault</div>}
    </>
  );
}
