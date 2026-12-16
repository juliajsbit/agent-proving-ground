import { NextResponse } from "next/server";
import { z } from "zod";
import { getTrial, saveLabel } from "@/src/core/store";

export const dynamic = "force-dynamic";

const LabelRequest = z.object({
  trialId: z.string(),
  labels: z.array(z.object({ criterionId: z.string(), verdict: z.enum(["pass", "fail", "n/a"]), note: z.string().optional() })).min(1),
});

/** Human labels for judge calibration. Stored per (trial, criterion); relabeling overwrites. */
export async function POST(req: Request) {
  const parsed = LabelRequest.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid label payload" }, { status: 400 });
  const trial = getTrial(parsed.data.trialId);
  if (!trial) return NextResponse.json({ error: "trial not found" }, { status: 404 });
  if (!trial.grades.policy.graded) return NextResponse.json({ error: "this trial has no judge grades to compare with" }, { status: 400 });
  const known = new Set(trial.grades.policy.criteria.map((c) => c.id));
  for (const l of parsed.data.labels) {
    if (!known.has(l.criterionId)) return NextResponse.json({ error: `unknown criterion ${l.criterionId}` }, { status: 400 });
    saveLabel({ trial_id: trial.id, criterion_id: l.criterionId, verdict: l.verdict, note: l.note ?? null });
  }
  return NextResponse.json({ saved: parsed.data.labels.length });
}
