import { NextResponse } from "next/server";
import { getRun, getTrials, jobCounts } from "@/src/core/store";
import { scorecard } from "@/src/metrics/scorecard";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = getRun(id);
  if (!run) return NextResponse.json({ error: "not found" }, { status: 404 });
  const trials = getTrials(id);
  return NextResponse.json({ run, jobs: jobCounts(id), scorecard: scorecard(trials, run.config.agentIds, run.config.trials) });
}
