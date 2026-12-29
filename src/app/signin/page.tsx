"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function Signin() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "register">("register");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/auth?mode=${mode}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "failed");
      router.push("/app");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="landing" style={{ maxWidth: 460, paddingTop: 120 }}>
      <div style={{ fontWeight: 700, fontSize: 20, marginBottom: 30 }}>
        sentinel<span style={{ color: "var(--accent)" }}>.</span>
      </div>
      <div className="card">
        <h2>{mode === "register" ? "Create your account" : "Welcome back"}</h2>
        <p className="muted" style={{ fontSize: 13 }}>
          One account, one shared cloud computer, as many agents as you want.
        </p>
        <form onSubmit={submit}>
          <label>Email</label>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
          <label>Password</label>
          <input type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="at least 8 characters" />
          {err ? <p className="bad" style={{ fontSize: 13 }}>{err}</p> : null}
          <div className="row" style={{ marginTop: 16 }}>
            <button className="btn primary" disabled={busy}>
              {busy ? "…" : mode === "register" ? "Create account" : "Sign in"}
            </button>
            <button
              type="button"
              className="btn small"
              onClick={() => setMode(mode === "register" ? "login" : "register")}
            >
              {mode === "register" ? "I have an account" : "New here? Register"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
