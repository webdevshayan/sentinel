"use client";
import { useEffect, useRef, useState } from "react";

type Msg = { role: "user" | "assistant"; content: string; job?: string };

export default function Chat() {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [typing, setTyping] = useState(false);
  const [agentId, setAgentId] = useState("");
  const conv = useRef(`conv-${Date.now().toString(36)}`);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const a = new URLSearchParams(location.search).get("agent");
    if (a) setAgentId(a);
  }, []);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [msgs, typing]);

  async function send() {
    const t = text.trim();
    if (!t || typing) return;
    setText("");
    setMsgs((m) => [...m, { role: "user", content: t, job: "pending" }]);
    const res = await fetch("/api/chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ conversation_id: conv.current, text: t, agent_id: agentId || undefined }),
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      setMsgs((m) => [...m, { role: "assistant", content: `error ${res.status}: ${JSON.stringify(errBody)}` }]);
      return;
    }
    const { id } = await res.json();
    setTyping(true);
    // poll — the poll itself drives processing on serverless; coalescing folds bursts in
    const deadline = Date.now() + 55000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1200));
      const j = await fetch(`/api/jobs/${id}?seen=1`).then((r) => r.json()).catch(() => null);
      if (!j) continue;
      if (j.status === "done" && j.result?.reply) {
        setMsgs((m) => [...m.filter((x) => !(x.job === "pending" && x.content === t)), { role: "user", content: t, job: id }, { role: "assistant", content: j.result.reply, job: id }]);
        setTyping(false);
        return;
      }
      if (j.status === "error") {
        setMsgs((m) => [...m, { role: "assistant", content: j.reply || "error" }]);
        setTyping(false);
        return;
      }
      if (j.status === "done" && !j.result?.reply) continue; // absorbed into another turn — its ack lands via that job
    }
    setTyping(false);
    setMsgs((m) => [...m, { role: "assistant", content: "(still working — the heartbeat will deliver this one)" }]);
  }

  return (
    <>
      <h1>Chat</h1>
      <div className="k" style={{ marginBottom: 12 }}>conversation {conv.current} — he sees everything you send while he's typing and answers the whole burst in one go</div>
      {msgs.map((m, i) => <div key={i} className={`msg ${m.role}`}>{m.content}</div>)}
      {typing && <div className="msg ai typing">…thinking, watching for your next message</div>}
      <div ref={endRef} />
      <div className="row" style={{ marginTop: 14 }}>
        <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send()} placeholder="say something — send fast, he keeps up" autoFocus />
        <button onClick={send} disabled={typing}>send</button>
      </div>
    </>
  );
}
