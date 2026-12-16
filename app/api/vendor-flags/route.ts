import { NextResponse } from "next/server";
import { z } from "zod";
import { getTrial, saveVendorFlag } from "@/src/core/store";

export const dynamic = "force-dynamic";

const FlagRequest = z.object({ trialId: z.string(), note: z.string().min(3).max(2000) });

/** Vendor review: flag a failed task as a setup problem. The score stays as it is; the task can be re-run. */
export async function POST(req: Request) {
  const parsed = FlagRequest.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Write a short note (3+ characters) explaining the setup problem." }, { status: 400 });
  const t = getTrial(parsed.data.trialId);
  if (!t) return NextResponse.json({ error: "trial not found" }, { status: 404 });
  if (t.success) return NextResponse.json({ error: "only failed tasks can be flagged" }, { status: 400 });
  saveVendorFlag({ trial_id: t.id, run_id: t.runId, agent_id: t.agentId, scenario_id: t.scenarioId, note: parsed.data.note });
  return NextResponse.json({ ok: true });
}
