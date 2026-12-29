"use client";
import { useEffect, useState } from "react";

export default function Files() {
  const [data, setData] = useState<any>(null);
  const [path, setPath] = useState("");
  const [content, setContent] = useState("");
  const load = () => fetch("/api/files").then((r) => r.json()).then(setData).catch(() => {});
  useEffect(() => { load(); }, []);
  async function save() {
    if (!path.trim() || !content.trim()) return;
    await fetch("/api/files", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path, content }) });
    setContent(""); load();
  }
  return (
    <>
      <h1>Files — you decide where they live</h1>
      <div className="card">Backend: <b>{data?.backend ?? "…"}</b> — blob (cloud) · box (your VPS / Termux phone / Arch desktop via the box-bridge) · s3 (AWS/MinIO/R2) · local disk. Set <code>FILES_BACKEND</code> to switch; the agent's save_file/read_file tools use the same backend.</div>
      <div className="card">
        <input placeholder="path (e.g. reports/q1.md)" value={path} onChange={(e) => setPath(e.target.value)} style={{ marginBottom: 8 }} />
        <textarea placeholder="content" rows={4} value={content} onChange={(e) => setContent(e.target.value)} style={{ marginBottom: 8 }} />
        <button onClick={save}>save</button>
      </div>
      {(data?.files || []).map((f: any) => (
        <div key={f.id} className="card row" style={{ justifyContent: "space-between" }}>
          <span><b>{f.path}</b> <span className="pill">{f.backend}</span> <span className="k">{f.size}b</span></span>
        </div>
      ))}
      {data && (data.files || []).length === 0 && <div className="card k">no files yet</div>}
    </>
  );
}
