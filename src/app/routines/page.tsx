"use client";
import { useEffect, useState } from "react";

export default function Routines() {
  const [list, setList] = useState<any[]>([]);
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [schedule, setSchedule] = useState("*/15 * * * *");
  const load = () => fetch("/api/routines").then((r) => r.json()).then((d) => setList(d.routines || [])).catch(() => {});
  useEffect(() => { load(); }, []);
  async function add() {
    if (!title.trim() || !prompt.trim()) return;
    await fetch("/api/routines", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title, prompt, schedule }) });
    setTitle(""); setPrompt(""); load();
  }
  async function remove(id: string) {
    await fetch(`/api/routines/${id}`, { method: "DELETE" }); load();
  }
  return (
    <>
      <h1>Routines — saved workflows on a schedule</h1>
      <div className="card">5-field cron; minimum interval 5 minutes (Grok-Bot parity). The heartbeat + cron run due routines 24/7 and push results via ntfy.</div>
      <div className="card">
        <input placeholder="title" value={title} onChange={(e) => setTitle(e.target.value)} style={{ marginBottom: 8 }} />
        <textarea placeholder="what the agent should do each run" value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={3} style={{ marginBottom: 8 }} />
        <div className="row"><input placeholder="*/15 * * * *" value={schedule} onChange={(e) => setSchedule(e.target.value)} /><button onClick={add}>save routine</button></div>
      </div>
      {list.map((r) => (
        <div key={r.id} className="card row" style={{ justifyContent: "space-between" }}>
          <div><b>{r.title}</b> <span className="pill">{r.schedule}</span><div className="k" style={{ marginTop: 4 }}>{r.prompt.slice(0, 120)}</div></div>
          <button onClick={() => remove(r.id)}>remove</button>
        </div>
      ))}
      {list.length === 0 && <div className="card k">no routines yet</div>}
    </>
  );
}
