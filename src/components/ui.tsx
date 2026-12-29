"use client";

import { useCallback, useEffect, useState } from "react";

export async function api<T = unknown>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
  return json;
}

export function useApi<T>(path: string, deps: unknown[] = []): { data: T | null; error: string; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    api<T>(path)
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "failed"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, tick, ...deps]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, reload };
}

export function Pill({ status }: { status: string }) {
  const cls = status === "healthy" || status === "online" || status === "success" ? "ok" : status === "pending" || status === "limited" || status === "unknown" ? "warn" : "bad";
  return <span className={`pill ${cls}`}>{status}</span>;
}

export function Row({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`row ${className}`}>{children}</div>;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="muted" style={{ fontSize: 14 }}>{children}</p>;
}
