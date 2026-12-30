"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/components/ui";

interface AgentItem {
  id: string;
  name: string;
  is_primary: boolean;
  section: string;
}

// Route group (app) serves pages at the site root — do NOT prefix with /app.
const NAV = [
  { href: "/", label: "Dashboard", section: "" },
  { href: "/approvals", label: "Approvals", section: "" },
  { href: "/routines", label: "Routines", section: "" },
  { href: "/runs", label: "Run history", section: "" },
  { href: "/pages", label: "Pages", section: "" },
  { href: "/templates", label: "Templates", section: "" },
  { href: "/keys", label: "AI keys", section: "Infrastructure" },
  { href: "/browser", label: "Browser keys", section: "Infrastructure" },
  { href: "/nodes", label: "Your hardware", section: "Infrastructure" },
  { href: "/vault", label: "Vault", section: "Infrastructure" },
  { href: "/connectors", label: "Connectors", section: "Infrastructure" },
  { href: "/audit", label: "Audit log", section: "Infrastructure" },
];

export function ShellClient({
  email,
  agents,
  children,
}: {
  email: string;
  agents: AgentItem[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [job, setJob] = useState("");
  const [busy, setBusy] = useState(false);

  const main = agents.filter((a) => a.section === "main");
  const hidden = agents.filter((a) => a.section === "hidden");

  async function createAgent() {
    if (!name.trim()) return;
    setBusy(true);
    try {
      await api("/api/agents", { method: "POST", body: JSON.stringify({ name, job }) });
      setName("");
      setJob("");
      setCreating(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    await api("/api/auth", { method: "DELETE" });
    router.push("/signin");
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          sentinel<span style={{ color: "var(--accent)" }}>.</span>
        </div>
        <div className="kv">{email}</div>
        <nav className="nav">
          <div className="section">Agents</div>
          {main.map((a) => (
            <Link key={a.id} href={`/agent/${a.id}`} className={`agent-item ${pathname === `/agent/${a.id}` ? "active" : ""}`}>
              <span>
                {a.is_primary ? "★ " : ""}
                {a.name}
              </span>
            </Link>
          ))}
          {hidden.length > 0 ? <div className="section">Hidden</div> : null}
          {hidden.map((a) => (
            <Link key={a.id} href={`/agent/${a.id}`} className={`agent-item ${pathname === `/agent/${a.id}` ? "active" : ""}`}>
              <span>{a.name}</span>
            </Link>
          ))}
          {creating ? (
            <div style={{ padding: "8px 10px" }}>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="name (e.g. Bug Repro)" style={{ marginBottom: 6 }} />
              <textarea value={job} onChange={(e) => setJob(e.target.value)} placeholder="their job…" rows={2} style={{ marginBottom: 6 }} />
              <div className="row">
                <button className="btn small primary" disabled={busy} onClick={createAgent}>
                  add
                </button>
                <button className="btn small" onClick={() => setCreating(false)}>
                  cancel
                </button>
              </div>
            </div>
          ) : (
            <button className="btn small" style={{ margin: "8px 10px", width: "fit-content" }} onClick={() => setCreating(true)}>
              + new agent
            </button>
          )}
          {NAV.map((item) => (
            <span key={item.href}>
              {item.section ? <div className="section">{item.section}</div> : null}
              <Link href={item.href} className={pathname === item.href ? "active" : ""}>
                {item.label}
              </Link>
            </span>
          ))}
          <div style={{ marginTop: 20 }}>
            <button className="btn small" onClick={logout}>
              sign out
            </button>
          </div>
        </nav>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
