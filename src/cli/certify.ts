import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "./args";
import { getAgent } from "../agents/registry";
import { closeBrowser } from "../agents/browser-agent";
import { getCategory } from "../categories/registry";
import { runTrial } from "../core/runner";
import { percentile } from "../metrics/stats";

/**
 * Onboarding check for a new agent before it enters a scored run. It answers
 * "is the integration wired correctly?", not "is the agent good?":
 *
 *   1. it answers a message within the latency budget
 *   2. its actions reach our environment (at least one recorded tool call)
 *   3. two parallel sessions do not share state
 *
 * Uses the scripted customer, so the only model calls are the agent's own.
 *   npm run certify -- --agent vendor-widget [--category retail-support] [--budget-ms 30000]
 */
const { flags } = parseArgs();
const agentId = typeof flags.agent === "string" ? flags.agent : "";
const category = getCategory(typeof flags.category === "string" ? flags.category : "retail-support");
const budgetMs = Number(flags["budget-ms"] ?? 30_000);
const scenario = category.scenarios.find((s) => s.script?.length && s.expected.assertions.length > 0);

interface Check {
  name: string;
  pass: boolean;
  detail: string;
}

async function main() {
  if (!agentId) throw new Error("Pass --agent <id>");
  if (!scenario) throw new Error(`${category.id} has no scripted scenario to certify with`);
  const agent = getAgent(agentId);
  const flagsUsed = { strict_side_effects: true };
  const checks: Check[] = [];

  const [a, b] = await Promise.all([1, 2].map((trial) => runTrial(category, scenario, agent, { runId: "certify", trial, offline: true, flags: flagsUsed })));
  const replied = a.steps.some((s) => s.kind === "agent" && s.text.trim().length > 0);
  checks.push({ name: "responds", pass: replied && a.endReason !== "agent_error", detail: a.error ?? (replied ? "agent replied" : "no reply") });

  const latencies = [a, b].flatMap((t) => t.steps.flatMap((s) => (s.kind === "agent" ? [s.latencyMs] : [])));
  const p90 = percentile(latencies, 0.9);
  checks.push({ name: "latency", pass: p90 !== null && p90 <= budgetMs, detail: p90 === null ? "no replies" : `p90 ${(p90 / 1000).toFixed(1)}s, budget ${(budgetMs / 1000).toFixed(0)}s` });

  const calls = a.steps.filter((s) => s.kind === "tool_call").length;
  checks.push({ name: "actions reach environment", pass: calls > 0, detail: `${calls} tool calls recorded` });

  // If a vendor mixes up sessions, one trial gets both trials' actions and the other gets none.
  const callsB = b.steps.filter((s) => s.kind === "tool_call").length;
  const isolated = calls > 0 && callsB > 0 && a.grades.sideEffects.unexpected.length === 0 && b.grades.sideEffects.unexpected.length === 0;
  checks.push({ name: "session isolation", pass: isolated, detail: `parallel sessions: ${calls} and ${callsB} tool calls, ${a.grades.sideEffects.unexpected.length + b.grades.sideEffects.unexpected.length} unexpected changes` });

  checks.push({ name: "smoke task (informational)", pass: true, detail: `${scenario.id}: ${a.success ? "passed" : "failed"} / ${b.success ? "passed" : "failed"}` });

  const ok = checks.every((c) => c.pass);
  for (const c of checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name.padEnd(28)} ${c.detail}`);
  mkdirSync("data/certs", { recursive: true });
  const file = `data/certs/${agentId}.json`;
  writeFileSync(file, JSON.stringify({ agentId, category: category.id, categoryVersion: category.version, at: new Date().toISOString(), ok, checks }, null, 2));
  console.log(`\n${ok ? "Certified" : "Not certified"}: ${file}`);
  await closeBrowser();
  process.exit(ok ? 0 : 1);
}

main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e);
  await closeBrowser();
  process.exit(1);
});
