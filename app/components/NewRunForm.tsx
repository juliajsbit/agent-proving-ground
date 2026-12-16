"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

interface Props {
  categories: { id: string; name: string; scenarios: number }[];
  agents: { id: string; label: string; offline: boolean }[];
  live: boolean;
}

export function NewRunForm({ categories, agents, live }: Props) {
  const router = useRouter();
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? "");
  const [offline, setOffline] = useState(!live);
  const [picked, setPicked] = useState<string[]>(live ? agents.map((a) => a.id) : agents.filter((a) => a.offline).map((a) => a.id));
  const [trials, setTrials] = useState(3);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const usable = agents.filter((a) => !offline || a.offline);
  const chosen = picked.filter((id) => usable.some((a) => a.id === id));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch("/api/runs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ categoryId, agentIds: chosen, trials, offline }),
    });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) return setError(body.error ?? "Could not start the run");
    router.push(`/runs/${body.id}`);
  }

  return (
    <form className="inline" onSubmit={submit}>
      <label className="field">
        Category
        <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.name} ({c.scenarios} scenarios)</option>
          ))}
        </select>
      </label>
      <label className="field">
        Trials per scenario
        <input type="number" min={1} max={10} value={trials} onChange={(e) => setTrials(Number(e.target.value))} style={{ width: 90 }} />
      </label>
      <fieldset className="field" style={{ border: "none", padding: 0, margin: 0 }}>
        <span>Agents</span>
        <div style={{ display: "flex", gap: 12 }}>
          {usable.map((a) => (
            <label key={a.id} style={{ color: "var(--ink)" }}>
              <input type="checkbox" checked={picked.includes(a.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, a.id] : picked.filter((x) => x !== a.id))} /> {a.label}
            </label>
          ))}
        </div>
      </fieldset>
      <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <input type="checkbox" checked={offline} disabled={!live} onChange={(e) => setOffline(e.target.checked)} /> Offline (scripted customer, no judge)
      </label>
      <button disabled={busy || chosen.length === 0}>{busy ? "Starting..." : "Start run"}</button>
      {!live && <span className="muted">No API credentials found, so only offline runs are available.</span>}
      {error && <span className="badge fail">{error}</span>}
    </form>
  );
}
