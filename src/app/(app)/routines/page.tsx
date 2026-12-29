"use client";

import { useState } from "react";
import Link from "next/link";
import { api, useApi, Empty } from "@/components/ui";

interface RoutineItem {
  id: string;
  name: string;
  agent_id: string;
  trigger_kind: string;
  trigger: { everyMinutes?: number; at?: { h: number; m: number }; weekdays?: number[] };
  prompt: string;
  enabled: boolean;
  webhook_token: string;
  next_fire_at: number;
  last_run_at: number;
}

export default function Routines() {
  const { data, reload } = useApi<{ routines: RoutineItem[] }>("/api/routines");
  const { data: agents } = useApi<{ agents: { id: string; name: string }[] }>("/api/agents");
  const [agentId, setAgentId] = useState("");
  const [name, setName] = useState("");
  const [schedule, setSchedule] = useState("");
  const [prompt, setPrompt] = useState("");
  const [kind, setKind] = useState("schedule");
  const [msg, setMsg] = useState("");

  async function add() {
    setMsg("");
    try {
      await api("/api/routines", { method: "POST", body: JSON.stringify({ agentId, name, schedule, prompt, trigger: kind }) });
      setName(""); setSchedule(""); setPrompt("");
      reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "failed");
    }
  }

  return (
    <div>
      <div className="topline">
        <h1>Routines</h1>
        <span className="kv">natural schedules, min 5-minute interval · webhooks for event triggers</span>
      </div>
      <div className="card">
        <h3>New routine</h3>
        <div className="grid2">
          <div>
            <label>Agent</label>
            <select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
              <option value="">— pick an agent —</option>
              {(agents?.agents ?? []).map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
            <label>Name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="morning inbox sweep" />
            <label>Trigger</label>
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="schedule">schedule</option>
              <option value="webhook">webhook</option>
            </select>
            {kind === "schedule" ? (
              <>
                <label>Schedule (plain language)</label>
                <input value={schedule} onChange={(e) => setSchedule(e.target.value)} placeholder='every weekday at 8am · every 2 hours' />
              </>
            ) : null}
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn primary" disabled={!agentId || !name || !prompt} onClick={add}>Create</button>
            </div>
          </div>
          <div>
            <label>What should the agent do?</label>
            <textarea rows={7} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="check the inbox, draft replies for anything from the client, and post a summary to the Daily Brief page…" />
          </div>
        </div>
        {msg ? <p className="bad" style={{ fontSize: 13 }}>{msg}</p> : null}
      </div>

      {(data?.routines ?? []).length === 0 ? <Empty>No routines yet.</Empty> : null}
      <table className="list">
        <thead>
          <tr><th>Routine</th><th>Trigger</th><th>Next fire</th><th></th></tr>
        </thead>
        <tbody>
          {(data?.routines ?? []).map((r) => (
            <tr key={r.id}>
              <td>
                <strong>{r.name}</strong>
                <div className="muted" style={{ fontSize: 13 }}>
                  agent: <Link href={`/app/agent/${r.agent_id}`}>{(agents?.agents ?? []).find((a) => a.id === r.agent_id)?.name ?? r.agent_id.slice(0, 8)}</Link> · {r.prompt.slice(0, 90)}
                </div>
                {r.webhook_token ? <div className="kv mono">POST /api/hooks/{r.webhook_token}</div> : null}
              </td>
              <td className="muted">
                {r.trigger_kind === "schedule"
                  ? r.trigger.everyMinutes
                    ? `every ${r.trigger.everyMinutes} min`
                    : r.trigger.at
                      ? `at ${r.trigger.at.h}:${String(r.trigger.at.m).padStart(2, "0")}${r.trigger.weekdays ? " · " + r.trigger.weekdays.join(",") : ""}`
                      : JSON.stringify(r.trigger)
                  : "webhook"}
              </td>
              <td className="muted">{r.next_fire_at ? new Date(r.next_fire_at).toLocaleString() : "—"}</td>
              <td>
                <div className="row">
                  <button
                    className="btn small"
                    onClick={async () => {
                      await api("/api/routines/" + r.id, { method: "PATCH", body: JSON.stringify({ enabled: !r.enabled }) });
                      reload();
                    }}
                  >
                    {r.enabled ? "pause" : "enable"}
                  </button>
                  <button
                    className="btn small danger"
                    onClick={async () => {
                      await api("/api/routines/" + r.id, { method: "DELETE" });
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
    </div>
  );
}
