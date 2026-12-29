"use client";

import { useState } from "react";
import { api, useApi, Empty } from "@/components/ui";

interface PageRow {
  id: string;
  title: string;
  preview: string;
  updated_at: number;
}

export default function Pages() {
  const { data, reload } = useApi<{ pages: PageRow[] }>("/api/pages");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [anchor, setAnchor] = useState("");
  const [comment, setComment] = useState("");
  const [msg, setMsg] = useState("");

  async function create() {
    await api("/api/pages", { method: "POST", body: JSON.stringify({ title, content }) });
    setTitle(""); setContent("");
    reload();
  }

  async function sendComments() {
    if (!data?.pages?.length) return;
    setMsg("");
    try {
      const r = await api<{ applied: number; reply?: string }>(`/api/pages/${data.pages[0]!.id}/comments`, {
        method: "POST",
        body: JSON.stringify({ comments: [{ anchor, comment }], apply: true }),
      });
      setMsg(r.applied ? `agent applied your comment${r.reply ? ": " + r.reply.slice(0, 200) : ""}` : "comment stored — apply runs with the agent");
      reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "failed");
    }
  }

  return (
    <div>
      <div className="topline">
        <h1>Pages</h1>
        <span className="kv">documents the agents write · comment on any part, agents edit that spot</span>
      </div>
      <div className="card">
        <h3>New page</h3>
        <div className="row">
          <input style={{ width: 260 }} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Weekly report" />
          <textarea rows={3} value={content} onChange={(e) => setContent(e.target.value)} placeholder="initial content (markdown)" />
          <button className="btn" disabled={!title} onClick={create}>create</button>
        </div>
      </div>
      {(data?.pages ?? []).length === 0 ? <Empty>No pages yet — agents write reports and presentations here.</Empty> : (
        <table className="list">
          <thead><tr><th>Page</th><th>Updated</th></tr></thead>
          <tbody>
            {(data?.pages ?? []).map((p) => (
              <tr key={p.id}>
                <td><strong>{p.title}</strong><div className="muted" style={{ fontSize: 13 }}>{p.preview}…</div></td>
                <td className="muted">{new Date(p.updated_at).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {(data?.pages ?? []).length > 0 ? (
        <div className="card">
          <h3>Comment on the newest page (batch edits)</h3>
          <label>Anchor — the text you&apos;re pointing at</label>
          <input value={anchor} onChange={(e) => setAnchor(e.target.value)} placeholder="the summary section" />
          <label>What should change?</label>
          <textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="make this punchier and add last week's numbers" />
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn primary" disabled={!comment} onClick={sendComments}>send to agent</button>
            {msg ? <span className="muted" style={{ fontSize: 13 }}>{msg}</span> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
