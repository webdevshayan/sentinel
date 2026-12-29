"use client";

import { useApi, api, Pill, Empty } from "@/components/ui";

interface ApprovalsResp {
  approvals: { id: string; op: string; summary: string; risk: string; status: string; agent_id: string }[];
  rules: { op: string; decision: string }[];
}

export default function Approvals() {
  const { data, reload } = useApi<ApprovalsResp>("/api/approvals");
  const pending = (data?.approvals ?? []).filter((a) => a.status === "pending");
  const decided = (data?.approvals ?? []).filter((a) => a.status !== "pending").slice(0, 30);

  async function decide(id: string, decision: string) {
    await api("/api/approvals", { method: "POST", body: JSON.stringify({ id, decision }) });
    reload();
  }

  async function setOpRule(op: string, decision: string) {
    await api("/api/approvals/rules", { method: "POST", body: JSON.stringify({ op, decision }) });
    reload();
  }

  return (
    <div>
      <div className="topline">
        <h1>Approvals</h1>
        <span className="kv">Auto Review classifies every sensitive action before it runs</span>
      </div>
      {pending.length === 0 ? <Empty>Nothing pending. Sensitive actions (payments, shell commands, credentials) pause here.</Empty> : null}
      {pending.map((a) => (
        <div className="card" key={a.id}>
          <div className="row spread">
            <div>
              <Pill status={a.risk} /> <strong>{a.summary}</strong>
              <div className="kv mono">{a.op}</div>
            </div>
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn small primary" onClick={() => decide(a.id, "allow_once")}>Allow once</button>
            <button className="btn small" onClick={() => decide(a.id, "always")}>Always allow</button>
            <button className="btn small danger" onClick={() => decide(a.id, "deny")}>Deny</button>
          </div>
        </div>
      ))}
      {(data?.rules ?? []).length > 0 ? (
        <div className="card">
          <h3>Pre-approved action types</h3>
          <table className="list">
            <tbody>
              {(data?.rules ?? []).map((r) => (
                <tr key={r.op}>
                  <td className="mono">{r.op}</td>
                  <td>{r.decision === "always_allow" ? <span className="pill ok">always allow</span> : <span className="pill bad">never</span>}</td>
                  <td style={{ width: 80 }}>
                    <button className="btn small" onClick={() => setOpRule(r.op, "ask")}>revert to ask</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {decided.length > 0 ? (
        <div className="card">
          <h3>Recent decisions</h3>
          <table className="list">
            <tbody>
              {decided.map((a) => (
                <tr key={a.id}>
                  <td>{a.summary}</td>
                  <td>{a.status === "allowed" ? <span className="pill ok">allowed</span> : <span className="pill bad">denied</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
