"use client";

import Link from "next/link";
import { useApi, Pill, Empty } from "@/components/ui";

interface AgentsResp {
  agents: { id: string; name: string; job: string; last_message_at: number }[];
}
interface ApprovalsResp {
  approvals: { id: string; summary: string; op: string; risk: string; status: string }[];
}
interface ProvidersResp {
  providers: { id: string; name: string; model: string; keys: { id: string; status: string }[] }[];
}
interface HealthResp {
  persistent: boolean;
  secretsConfigured: boolean;
}

export default function Dashboard() {
  const { data: agentsData } = useApi<AgentsResp>("/api/agents");
  const { data: approvalsData } = useApi<ApprovalsResp>("/api/approvals?status=pending");
  const { data: providersData } = useApi<ProvidersResp>("/api/providers");
  const { data: health } = useApi<HealthResp>("/api/health");

  const pending = approvalsData?.approvals ?? [];
  const keyStats = (providersData?.providers ?? []).flatMap((p) => p.keys);
  const healthy = keyStats.filter((k) => k.status === "healthy").length;

  return (
    <div>
      <div className="topline">
        <h1>Dashboard</h1>
        <span className="kv">
          db: {health?.persistent ? <span className="ok">persistent</span> : <span className="bad">not configured</span>} ·
          secrets: {health?.secretsConfigured ? <span className="ok">set</span> : <span className="warn">dev fallback</span>}
        </span>
      </div>

      {pending.length > 0 ? (
        <div className="card" style={{ borderColor: "var(--warn)" }}>
          <h3>
            {pending.length} action{pending.length === 1 ? "" : "s"} waiting for your approval
          </h3>
          {pending.slice(0, 3).map((a) => (
            <p key={a.id} className="muted" style={{ fontSize: 14 }}>
              <Pill status={a.risk} /> {a.summary}
            </p>
          ))}
          <Link className="btn small" href="/app/approvals">
            Review approvals →
          </Link>
        </div>
      ) : null}

      <div className="card">
        <div className="row spread">
          <h3>Your agents</h3>
          <span className="kv">
            {healthy}/{keyStats.length} AI keys healthy
          </span>
        </div>
        {(agentsData?.agents ?? []).length === 0 ? (
          <Empty>Create your first agent from the sidebar — give it a name and a job.</Empty>
        ) : (
          <table className="list">
            <thead>
              <tr>
                <th>Agent</th>
                <th>Job</th>
                <th>Last activity</th>
              </tr>
            </thead>
            <tbody>
              {(agentsData?.agents ?? []).map((a) => (
                <tr key={a.id}>
                  <td>
                    <Link href={`/app/agent/${a.id}`}>{a.name}</Link>
                  </td>
                  <td className="muted">{a.job}</td>
                  <td className="muted">{a.last_message_at ? new Date(a.last_message_at).toLocaleString() : "never"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="grid2">
        <div className="card">
          <h3>Quick start</h3>
          <ol style={{ fontSize: 14, color: "var(--muted)", paddingLeft: 18, margin: 0 }}>
            <li>Add an AI provider + keys in <Link href="/app/keys">AI keys</Link> (multiple accounts welcome).</li>
            <li>Attach browser accounts in <Link href="/app/browser">Browser keys</Link> for real browser use.</li>
            <li>Register your VPS / Termux phone / desktop in <Link href="/app/nodes">Your hardware</Link> — files live there.</li>
            <li>Chat with an agent; give it routines; approve what it asks.</li>
          </ol>
        </div>
        <div className="card">
          <h3>24/7 guarantee</h3>
          <p className="muted" style={{ fontSize: 14 }}>
            Routines fire on the heartbeat (every 5 minutes via GitHub Actions) with Vercel Cron as the
            daily floor. Set <code>MIND_URL</code>-style secrets after deploy — see docs/DEPLOY.md. The
            tick also re-probes exhausted keys so your first call never waits on a dead account.
          </p>
        </div>
      </div>
    </div>
  );
}
