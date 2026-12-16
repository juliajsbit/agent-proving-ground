import { NextResponse } from "next/server";
import { z } from "zod";
import { createEvalRun, executeRun } from "@/src/core/dispatch";
import { listRuns } from "@/src/core/store";

export const dynamic = "force-dynamic";

const RunRequest = z.object({
  categoryId: z.string(),
  agentIds: z.array(z.string()).min(1),
  scenarioIds: z.array(z.string()).optional(),
  trials: z.number().int().min(1).max(10).default(3),
  offline: z.boolean().optional(),
  concurrency: z.number().int().min(1).max(16).optional(),
});

export function GET() {
  return NextResponse.json(listRuns());
}

/**
 * Dispatch: validate, queue the jobs, start the worker pool and return at once.
 * The run keeps going in the background; the page polls GET /api/runs/:id.
 * Jobs are durable, so a server restart mid-run can be resumed with `npm run eval -- --resume <id>`.
 */
export async function POST(req: Request) {
  const parsed = RunRequest.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues.map((i) => i.message).join("; ") }, { status: 400 });
  try {
    const run = createEvalRun(parsed.data);
    void executeRun(run.id).catch((e) => console.error(`run ${run.id} crashed:`, e));
    return NextResponse.json(run, { status: 202 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
