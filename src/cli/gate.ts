import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "./args";
import { getRun, getTrials, listRuns } from "../core/store";
import { pct, scorecard } from "../metrics/scorecard";

/**
 * Eval gate for CI. Compares a run with a committed baseline and exits 1 when
 * any agent's metric drops more than max_drop or below its floor.
 *
 *   npm run gate -- --baseline eval/baseline.offline.json [--run <id>]
 *   npm run gate -- --baseline eval/baseline.offline.json --write   (accept the current run as the new baseline)
 */
interface Baseline {
  category: string;
  category_version?: string;
  comparability_key?: string;
  trials: number;
  max_drop: number;
  agents: Record<string, { evaluation_score?: number; success_rate: number; pass_hat_k: number | null; policy_pass_rate: number | null; floor?: number }>;
}

const { flags } = parseArgs();
const baselinePath = typeof flags.baseline === "string" ? flags.baseline : "eval/baseline.offline.json";
const runId = typeof flags.run === "string" ? flags.run : listRuns()[0]?.id;
if (!runId) {
  console.error("No runs found. Run `npm run eval` first.");
  process.exit(1);
}
const run = getRun(runId)!;
const k = run.config.trials;
const scores = scorecard(getTrials(runId), run.config.agentIds, k);

if (flags.write) {
  const baseline: Baseline = {
    category: run.config.categoryId,
    category_version: run.benchmark.categoryVersion,
    comparability_key: run.benchmark.comparabilityKey,
    trials: k,
    max_drop: 0.05,
    agents: Object.fromEntries(scores.map((s) => [s.agentId, { evaluation_score: round(s.evaluationScore), success_rate: round(s.successRate), pass_hat_k: s.passHat[k] === null ? null : round(s.passHat[k]!), policy_pass_rate: s.policyPassRate === null ? null : round(s.policyPassRate) }])),
  };
  writeFileSync(baselinePath, JSON.stringify(baseline, null, 2) + "\n");
  console.log(`Wrote ${baselinePath} from ${runId}`);
  process.exit(0);
}

function round(x: number) {
  return Math.round(x * 1000) / 1000;
}

const baseline = JSON.parse(readFileSync(baselinePath, "utf8")) as Baseline;
const problems: string[] = [];
const lines: string[] = [];
if (baseline.category !== run.config.categoryId) problems.push(`run is for ${run.config.categoryId}, baseline is for ${baseline.category}`);
if (baseline.comparability_key && baseline.comparability_key !== run.benchmark.comparabilityKey) {
  problems.push(`benchmark changed (baseline ${baseline.category_version ?? "?"} key ${baseline.comparability_key}, run ${run.benchmark.categoryVersion} key ${run.benchmark.comparabilityKey}): scores are not comparable. If the change is intended, accept a new baseline with --write.`);
}
if (run.status !== "done") problems.push(`run status is ${run.status}: some trials did not run, so the gate refuses to pass`);

for (const [agentId, base] of Object.entries(baseline.agents)) {
  const s = scores.find((x) => x.agentId === agentId);
  if (!s || s.trials === 0) {
    problems.push(`${agentId}: missing from the run`);
    continue;
  }
  const check = (name: string, now: number | null, was: number | null) => {
    if (was === null || now === null) return;
    const drop = was - now;
    const floor = base.floor ?? 0;
    const status = drop > baseline.max_drop ? "FAIL" : now < floor ? "FAIL" : "ok";
    lines.push(`  ${agentId.padEnd(14)} ${name.padEnd(12)} ${pct(was).padStart(5)} -> ${pct(now).padStart(5)}  ${status}`);
    if (status === "FAIL") problems.push(`${agentId} ${name} dropped from ${pct(was)} to ${pct(now)} (allowed drop ${pct(baseline.max_drop)}${floor ? `, floor ${pct(floor)}` : ""})`);
  };
  check("score", s.evaluationScore, base.evaluation_score ?? null);
  check("success", s.successRate, base.success_rate);
  check(`pass^${k}`, s.passHat[k] ?? null, base.pass_hat_k);
  check("policy", s.policyPassRate, base.policy_pass_rate);
}

console.log(`Gate: ${runId} vs ${baselinePath}\n${lines.join("\n")}`);
if (problems.length) {
  console.log(`\nGate FAILED:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log("\nGate passed.");
