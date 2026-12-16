"use client";

import { useState } from "react";

type Verdict = "pass" | "fail" | "n/a";

export function LabelForm({ trialId, criteria, existing }: { trialId: string; criteria: { id: string; description: string }[]; existing: Record<string, Verdict> }) {
  const [values, setValues] = useState<Record<string, Verdict>>(existing);
  const [status, setStatus] = useState<string | null>(null);
  const complete = criteria.every((c) => values[c.id]);

  async function save() {
    setStatus("Saving...");
    const res = await fetch("/api/labels", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ trialId, labels: criteria.map((c) => ({ criterionId: c.id, verdict: values[c.id] })) }),
    });
    setStatus(res.ok ? "Saved" : ((await res.json()).error ?? "Could not save"));
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {criteria.map((c) => (
        <div key={c.id} title={c.description}>
          <div style={{ fontSize: 12, fontWeight: 600 }}>{c.id}</div>
          <div style={{ display: "flex", gap: 4 }}>
            {(["pass", "fail", "n/a"] as const).map((v) => (
              <button key={v} type="button" className={values[c.id] === v ? "" : "ghost"} style={{ padding: "2px 10px" }} onClick={() => setValues({ ...values, [c.id]: v })}>
                {v}
              </button>
            ))}
          </div>
        </div>
      ))}
      <button type="button" disabled={!complete} onClick={save}>Save labels</button>
      {status && <span className="muted">{status}</span>}
    </div>
  );
}
