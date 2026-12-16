import { getCategory } from "../categories/registry";
import { failedJobs, getRun, getTrials } from "../core/store";
import { pct, scorecard, usd, type AgentScore } from "../metrics/scorecard";

function table(rows: string[][]): string {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  return rows.map((r, ri) => r.map((c, i) => c.padEnd(widths[i])).join("  ") + (ri === 0 ? `\n${widths.map((w) => "-".repeat(w)).join("  ")}` : "")).join("\n");
}

export function printScorecard(runId: string) {
  const run = getRun(runId);
  if (!run) throw new Error(`No run ${runId}`);
  const trials = getTrials(runId);
  const category = getCategory(run.config.categoryId);
  const k = run.config.trials;
  const scores = scorecard(trials, run.config.agentIds, k);

  console.log(`\nRun ${run.id}  (${category.name}, ${run.config.scenarioIds.length} scenarios x ${k} trials, ${run.config.offline ? "offline" : "live"}, status ${run.status})`);
  console.log(`Benchmark ${run.benchmark?.categoryVersion}, judge ${run.benchmark?.judgeVersion}, key ${run.benchmark?.comparabilityKey}. Flags: ${Object.entries(run.flags).map(([f, v]) => `${f}=${v}`).join(" ")}\n`);

  const head = ["rank", "agent", "score", "success (95% CI)", `pass^${k}`, "accuracy", "policy", "relevance", "complete", "false claims", "cost/success", "p50"];
  const rows = scores.map((s: AgentScore) => [
    s.trials === 0 ? "-" : `${s.rank}${s.tiedWith.length ? " (tie)" : ""}`,
    s.agentId,
    pct(s.evaluationScore),
    `${pct(s.successRate)} (${s.successCI ? `${pct(s.successCI[0])}-${pct(s.successCI[1])}` : "-"})`,
    pct(s.passHat[k]),
    pct(s.dimensions.accuracy),
    pct(s.dimensions.policy_compliance),
    pct(s.dimensions.relevance),
    pct(s.completeness),
    String(s.findings.false_success_claim),
    usd(s.costPerSuccess),
    s.latencyP50Ms === null ? "-" : `${(s.latencyP50Ms / 1000).toFixed(1)}s`,
  ]);
  console.log(table([head, ...rows]));

  console.log("\nPer scenario (successes / trials, * = policy breach found by the judge):\n");
  const scen = run.config.scenarioIds.map((id) => {
    const sc = category.scenarios.find((s) => s.id === id)!;
    return [`${id}${sc.difficulty === "trap" ? " (trap)" : ""}`, ...scores.map((s) => {
      const b = s.byScenario[id];
      return b ? `${b.c}/${b.n}${b.policyFails ? ` *${b.policyFails}` : ""}` : "-";
    })];
  });
  console.log(table([["scenario", ...scores.map((s) => s.agentId)], ...scen]));

  const fails = scores.filter((s) => Object.keys(s.criterionFails).length);
  if (fails.length) {
    console.log("\nJudge: failed criteria (count of trials):");
    for (const s of fails) console.log(`  ${s.agentId}: ${Object.entries(s.criterionFails).map(([c, n]) => `${c} ${n}`).join(", ")}`);
  }
  const failed = failedJobs(runId);
  if (failed.length) {
    console.log(`\n${failed.length} trial(s) could not run (harness errors, not counted):`);
    for (const j of failed.slice(0, 5)) console.log(`  ${j.scenario_id} / ${j.agent_id} #${j.trial}: ${j.last_error}`);
  }
}
