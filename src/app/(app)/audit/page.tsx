"use client";

import { useApi, Empty } from "@/components/ui";

interface AuditRow {
  id: string;
  actor: string;
  action: string;
  target: string;
  meta: string;
  at: number;
}

export default function Audit() {
  const { data } = useApi<{ events: AuditRow[] }>("/api/audit");
  return (
    <div>
      <div className="topline">
        <h1>Audit log</h1>
        <span className="kv">every agent action and approval, append-only</span>
      </div>
      {(data?.events ?? []).length === 0 ? <Empty>Nothing logged yet.</Empty> : null}
      <table className="list">
        <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Detail</th></tr></thead>
        <tbody>
          {(data?.events ?? []).map((e) => (
            <tr key={e.id}>
              <td className="muted">{new Date(e.at).toLocaleString()}</td>
              <td>{e.actor}</td>
              <td className="mono">{e.action}{e.target ? ` · ${e.target.slice(0, 20)}` : ""}</td>
              <td className="muted mono" style={{ fontSize: 12 }}>{e.meta?.slice(0, 160)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
