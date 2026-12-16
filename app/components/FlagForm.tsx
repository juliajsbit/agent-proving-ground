"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function FlagForm({ trialId, existing }: { trialId: string; existing?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(existing ?? "");
  const [error, setError] = useState<string | null>(null);
  if (existing && !open) return <span className="badge warn" title={existing}>flagged as setup issue</span>;
  if (!open) return <button type="button" className="ghost" style={{ padding: "2px 8px", fontSize: 12 }} onClick={() => setOpen(true)}>Flag setup issue</button>;
  return (
    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="What was misconfigured?" style={{ width: 240 }} />
      <button
        type="button"
        style={{ padding: "2px 10px" }}
        onClick={async () => {
          const res = await fetch("/api/vendor-flags", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ trialId, note }) });
          if (!res.ok) return setError((await res.json()).error);
          setOpen(false);
          router.refresh();
        }}
      >
        Save
      </button>
      {error && <span className="badge fail">{error}</span>}
    </div>
  );
}

export function RerunButton({ runId, agentId, count }: { runId: string; agentId: string; count: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (count === 0) return null;
  return (
    <span>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const res = await fetch("/api/vendor-flags/rerun", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ runId, agentId }) });
          const body = await res.json();
          setBusy(false);
          if (!res.ok) return setError(body.error);
          router.push(`/runs/${body.id}`);
        }}
      >
        {busy ? "Starting..." : `Re-run ${count} flagged task${count > 1 ? "s" : ""}`}
      </button>
      {error && <span className="badge fail">{error}</span>}
    </span>
  );
}
