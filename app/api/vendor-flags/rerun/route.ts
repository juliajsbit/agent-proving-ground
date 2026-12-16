import { NextResponse } from "next/server";
import { z } from "zod";
import { createEvalRun, executeRun } from "@/src/core/dispatch";
import { getRun, getVendorFlags, markFlagsRerun } from "@/src/core/store";

export const dynamic = "force-dynamic";

const RerunRequest = z.object({ runId: z.string(), agentId: z.string() });

/** Re-runs only the flagged tasks for one agent, as a new run with the same benchmark. The original run is never changed. */
export async function POST(req: Request) {
  const parsed = RerunRequest.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid request" }, { status: 400 });
  const run = getRun(parsed.data.runId);
  if (!run) return NextResponse.json({ error: "run not found" }, { status: 404 });
  const open = getVendorFlags(run.id, parsed.data.agentId).filter((f) => f.status === "open");
  if (open.length === 0) return NextResponse.json({ error: "no open flags" }, { status: 400 });
  try {
    const rerun = createEvalRun({
      categoryId: run.config.categoryId,
      agentIds: [parsed.data.agentId],
      scenarioIds: [...new Set(open.map((f) => f.scenario_id))],
      trials: run.config.trials,
      offline: run.config.offline,
    });
    markFlagsRerun(run.id, parsed.data.agentId, rerun.id);
    void executeRun(rerun.id).catch((e) => console.error(`rerun ${rerun.id} crashed:`, e));
    return NextResponse.json({ id: rerun.id }, { status: 202 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
