"use client";

import { useApi, Empty } from "@/components/ui";

interface RunItem {
  id: string;
  routine_id: string;
  agent_id: string;
  trigger: string;
  status: string;
  result: string;
  error: string;
  started_at: number;
  finished_at: number;
}

export default function Runs() {
  const { data } = useApi<{ runs: RunItem[] }>("/api/runs");
  return (
    <div>
      <div className="topline">
        <h1>Run history</h1>
        <span className="kv">every routine execution, honestly recorded</span>
      </div>
      {(data?.runs ?? []).length === 0 ? <Empty>No runs yet — routines and webhook events appear here.</Empty> : null}
      <table className="list">
        <thead>
          <tr><th>When</th><th>Trigger</th><th>Status</th><th>Result</th></tr>
        </thead>
        <tbody>
          {(data?.runs ?? []).map((r) => (
            <tr key={r.id}>
              <td className="muted">{new Date(r.started_at).toLocaleString()}</td>
              <td>{r.trigger}</td>
              <td>
                <span className={`pill ${r.status === "success" ? "ok" : "bad"}`}>{r.status}</span>
                {r.error ? <div className="bad" style={{ fontSize: 12 }}>{r.error.slice(0, 140)}</div> : null}
              </td>
              <td className="muted">{r.result.slice(0, 200) || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
