import type { RunRecord, TrialResult } from "../core/types";
import { taskPoints } from "./scorecard";
import { pairwiseBootstrap } from "./stats";

export interface DriftRow {
  agentId: string;
  categoryId: string;
  comparabilityKey: string;
  current: { runId: string; at: string; score: number };
  previous: { runId: string; at: string; score: number } | null;
  change: number | null;
  ci: [number, number] | null;
  status: "improved" | "regressed" | "no significant change" | "first run";
}

/**
 * Vendors ship agent updates every week; a quarterly benchmark goes stale.
 * For each agent, compare its latest run with the previous run on the SAME
 * benchmark (same comparability key) and call a change only when a paired
 * bootstrap says it is real. Scheduled runs plus this check catch a vendor
 * regression within days instead of at the next refresh.
 */
export function detectDrift(runs: RunRecord[], trialsOf: (runId: string) => TrialResult[], confidence = 0.95): DriftRow[] {
  const done = runs.filter((r) => r.status === "done" && r.benchmark?.comparabilityKey).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const rows: DriftRow[] = [];
  const seen = new Set<string>();
  for (const run of done) {
    for (const agentId of run.config.agentIds) {
      const key = `${agentId}|${run.benchmark.comparabilityKey}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const prev = done.find((r) => r.createdAt < run.createdAt && r.benchmark.comparabilityKey === run.benchmark.comparabilityKey && r.config.agentIds.includes(agentId));
      const cur = taskPoints(trialsOf(run.id).filter((t) => t.agentId === agentId && t.endReason !== "harness_error"));
      const score = (rows: ReturnType<typeof taskPoints>) => {
        const p = rows.reduce((s, r) => s + r.points, 0);
        return p ? rows.reduce((s, r) => s + r.earned, 0) / p : 0;
      };
      const row: DriftRow = {
        agentId,
        categoryId: run.config.categoryId,
        comparabilityKey: run.benchmark.comparabilityKey,
        current: { runId: run.id, at: run.createdAt, score: score(cur) },
        previous: null,
        change: null,
        ci: null,
        status: "first run",
      };
      if (prev) {
        const old = taskPoints(trialsOf(prev.id).filter((t) => t.agentId === agentId && t.endReason !== "harness_error"));
        const cmp = pairwiseBootstrap(agentId, cur, agentId, old);
        row.previous = { runId: prev.id, at: prev.createdAt, score: score(old) };
        row.change = cmp.diff;
        row.ci = cmp.ci;
        row.status = cmp.pAbove >= confidence ? "improved" : cmp.pAbove <= 1 - confidence ? "regressed" : "no significant change";
      }
      rows.push(row);
    }
  }
  return rows;
}
