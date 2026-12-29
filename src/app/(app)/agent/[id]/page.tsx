"use client";

import { use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api, useApi, Empty } from "@/components/ui";

interface Msg {
  id: string;
  role: string;
  content: string;
  cards: { type: string; op: string; summary: string; approvalId?: string }[];
  created_at: number;
}
interface MemoryItem {
  id: string;
  kind: string;
  text: string;
}
interface RoutineItem {
  id: string;
  name: string;
  trigger: { everyMinutes?: number; at?: { h: number; m: number }; weekdays?: number[] };
  trigger_kind: string;
  prompt: string;
  enabled: boolean;
  next_fire_at: number;
}

export default function AgentChat({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"chat" | "memory" | "routines">("chat");
  const bottom = useRef<HTMLDivElement>(null);
  const { reload: reloadMem } = useApi("/api/agents/" + id + "/memory");
  const { data: memData, reload: reloadMemories } = useApi<{ memories: MemoryItem[] }>("/api/agents/" + id + "/memory");
  const { data: routineData, reload: reloadRoutines } = useApi<{ routines: RoutineItem[] }>("/api/routines?agentId=" + id);
  const { data: agentData } = useApi<{ agent: { name: string; job: string } }>("/api/agents/" + id);

  useEffect(() => {
    api<{ messages: Msg[] }>("/api/agents/" + id + "/messages")
      .then((r) => setMessages(r.messages))
      .catch((e) => setError(e instanceof Error ? e.message : "load failed"));
  }, [id]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  async function send() {
    const message = input.trim();
    if (!message || busy) return;
    setBusy(true);
    setError("");
    setInput("");
    setMessages((m) => [...m, { id: "tmp" + Date.now(), role: "user", content: message, cards: [], created_at: Date.now() }]);
    try {
      const res = await api<{ reply: string; cards: Msg["cards"] }>("/api/agents/" + id + "/chat", {
        method: "POST",
        body: JSON.stringify({ message }),
      });
      setMessages((m) => [...m, { id: "r" + Date.now(), role: "agent", content: res.reply, cards: res.cards, created_at: Date.now() }]);
      reloadMemories();
    } catch (e) {
      setError(e instanceof Error ? e.message : "send failed");
    } finally {
      setBusy(false);
    }
  }

  async function decide(approvalId: string, decision: string) {
    try {
      await api("/api/approvals", { method: "POST", body: JSON.stringify({ id: approvalId, decision }) });
      await api("/api/agents/" + id + "/messages").then((r) => setMessages((r as { messages: Msg[] }).messages));
    } catch (e) {
      setError(e instanceof Error ? e.message : "decision failed");
    }
  }

  async function forgetAll() {
    if (!confirm("Forget everything this agent has learned?")) return;
    await api("/api/agents/" + id + "/memory?all=1", { method: "DELETE" });
    reloadMemories();
  }

  return (
    <div>
      <div className="topline">
        <div>
          <h1>{agentData?.agent?.name ?? "Agent"}</h1>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>{agentData?.agent?.job}</p>
        </div>
        <div className="row">
          {(["chat", "memory", "routines"] as const).map((t) => (
            <button key={t} className={`btn small ${tab === t ? "primary" : ""}`} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </div>
      </div>

      {tab === "chat" ? (
        <div>
          <div className="chat">
            {messages.length === 0 ? (
              <Empty>Give {agentData?.agent?.name ?? "your agent"} real work: &ldquo;sign into X and pull my latest invoice&rdquo;, &ldquo;watch this page daily and tell me when Y&rdquo;…</Empty>
            ) : null}
            {messages.map((m) => (
              <div key={m.id} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {m.cards?.map((c, i) =>
                  c.type === "approval" && c.approvalId ? (
                    <div className="approval-card" key={i}>
                      <div className="title">approval needed</div>
                      <div style={{ fontSize: 14 }}>{c.summary}</div>
                      <div className="row" style={{ marginTop: 8 }}>
                        <button className="btn small primary" onClick={() => decide(c.approvalId!, "allow_once")}>Allow once</button>
                        <button className="btn small" onClick={() => decide(c.approvalId!, "always")}>Always allow</button>
                        <button className="btn small danger" onClick={() => decide(c.approvalId!, "deny")}>Deny</button>
                      </div>
                    </div>
                  ) : null,
                )}
                <div className={`msg ${m.role}`}>
                  {m.role === "user" ? m.content : <span style={{ whiteSpace: "pre-wrap" }}>{m.content}</span>}
                </div>
              </div>
            ))}
            <div ref={bottom} />
          </div>
          {error ? <p className="bad">{error}</p> : null}
          <div className="composer">
            <div className="inner">
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send();
                  }
                }}
                placeholder={busy ? "working…" : "assign work…"}
                disabled={busy}
              />
              <button className="btn primary" onClick={send} disabled={busy}>
                {busy ? "…" : "Send"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {tab === "memory" ? (
        <div className="card">
          <div className="row spread">
            <h3>Durable memory ({memData?.memories.length ?? 0})</h3>
            <button className="btn small danger" onClick={forgetAll}>forget everything</button>
          </div>
          {(memData?.memories ?? []).length === 0 ? (
            <Empty>Nothing learned yet. The agent writes memories as it works (facts, preferences, processes, goals).</Empty>
          ) : (
            <table className="list">
              <tbody>
                {(memData?.memories ?? []).map((m) => (
                  <tr key={m.id}>
                    <td style={{ width: 110 }}><span className="pill">{m.kind}</span></td>
                    <td>{m.text}</td>
                    <td style={{ width: 40 }}>
                      <button
                        className="btn small danger"
                        onClick={async () => {
                          await api("/api/agents/" + id + "/memory?memoryId=" + m.id, { method: "DELETE" });
                          reloadMem();
                          reloadMemories();
                        }}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : null}

      {tab === "routines" ? (
        <div className="card">
          <div className="row spread">
            <h3>Routines</h3>
            <Link className="btn small" href="/app/routines">manage all →</Link>
          </div>
          {(routineData?.routines ?? []).length === 0 ? (
            <Empty>Teach this agent recurring work: &ldquo;every weekday at 8am check …&rdquo;.</Empty>
          ) : (
            <table className="list">
              <tbody>
                {(routineData?.routines ?? []).map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.name}</strong>
                      <div className="muted" style={{ fontSize: 13 }}>{r.prompt.slice(0, 120)}</div>
                    </td>
                    <td className="muted">
                      {r.trigger_kind === "schedule"
                        ? `${r.trigger.everyMinutes ? "every " + r.trigger.everyMinutes + "m" : ""}${r.trigger.at ? " at " + r.trigger.at.h + ":" + String(r.trigger.at.m).padStart(2, "0") : ""}`
                        : "webhook"}
                    </td>
                    <td>{r.enabled ? <span className="pill ok">on</span> : <span className="pill bad">off</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : null}
    </div>
  );
}
