"use client";
import { useEffect, useState } from "react";

export default function Keys() {
  const [data, setData] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const load = () => fetch("/api/keys").then((r) => r.json()).then(setData).catch(() => {});
  useEffect(() => { load(); }, []);
  async function add(type: string, provider: string, key: string) {
    if (!key.trim()) return;
    const r = await fetch("/api/keys", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type, provider, key }) });
    setMsg(r.ok ? `added ${provider} key (sealed at rest)` : `error: ${JSON.stringify(await r.json())}`);
    load();
  }
  return (
    <>
      <h1>Keys — multiple providers, multiple keys, zero-delay racing</h1>
      <div className="card">Paste as many keys as you have. They're sealed at rest and live in pools: healthy keys race in <b>parallel</b>, first success wins, rate-limited keys cool down instead of ever delaying a first answer.</div>
      <h2>Add LLM key</h2>
      <KeyAdd providers={["openai", "grok", "openrouter", "gemini", "anthropic"]} onAdd={(p, k) => add("llm", p, k)} />
      <h2>Add browser-use key</h2>
      <KeyAdd providers={["hyperbrowser", "browserbase", "steel"]} onAdd={(p, k) => add("browser", p, k)} />
      <h2>Env pools (read-only)</h2>
      <div className="card">{(data?.env || []).map((e: any) => <div key={e.provider} className="row" style={{ justifyContent: "space-between" }}><span>{e.provider}</span><span className="pill">{e.keys} keys · {e.cooling} cooling</span></div>)}</div>
      <h2>Browser providers</h2>
      <div className="card">{(data?.browser || []).map((b: any) => <div key={b.provider} className="row" style={{ justifyContent: "space-between" }}><span>{b.provider}</span><span className="pill">{b.keys} · {b.cooling} cooling</span></div>)}</div>
      <h2>Registered keys</h2>
      <div className="card">{(data?.llm || []).map((k: any) => <div key={k.id} className="row" style={{ justifyContent: "space-between" }}><span>{k.provider}</span><span className={`pill ${k.cool_until > Date.now() ? "warn" : "ok"}`}>{k.status}</span></div>) || <span className="k">none in DB yet (env pools still work)</span>}</div>
      {msg && <div className="card">{msg}</div>}
    </>
  );
}

function KeyAdd({ providers, onAdd }: { providers: string[]; onAdd: (p: string, k: string) => void }) {
  const [p, setP] = useState(providers[0]);
  const [k, setK] = useState("");
  return (
    <div className="card row">
      <select value={p} onChange={(e) => setP(e.target.value)} style={{ width: 160 }}>{providers.map((x) => <option key={x}>{x}</option>)}</select>
      <input value={k} onChange={(e) => setK(e.target.value)} placeholder="paste key — comma-separate several" />
      <button onClick={() => { onAdd(p, k); setK(""); }}>add</button>
    </div>
  );
}
