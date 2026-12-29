"use client";
import { useState } from "react";

export default function Login() {
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState("");
  async function go() {
    const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw }) });
    const d = await r.json();
    if (d.ok) { setMsg("in — cookie set"); setTimeout(() => (location.href = "/"), 500); }
    else setMsg(d.error || "failed");
  }
  return (
    <>
      <h1>Login</h1>
      <div className="card"><div className="k" style={{ marginBottom: 8 }}>the shared SENTINEL_SECRET — one household, one key</div>
        <div className="row"><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} placeholder="secret" /><button onClick={go}>enter</button></div>
        {msg && <div style={{ marginTop: 10 }} className="k">{msg}</div>}
      </div>
    </>
  );
}
