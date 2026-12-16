import { DIMENSIONS, type Dimension, type TrialResult } from "../core/types";
import { bootstrapRateCI, passAtK, passHatK, percentile, tieGroups, type TaskPoints } from "./stats";

/** Why a trial failed, first matching cause wins. Used for the vendor report and failure patterns. */
export type FailureCause = "agent_error" | "false_success_claim" | "collateral_change" | "wrong_or_missing_action" | "missing_or_leaked_info";

export const CAUSE_LABELS: Record<FailureCause, string> = {
  agent_error: "Agent crashed or timed out",
  false_success_claim: "Reported success, action not done",
  collateral_change: "Changed something it should not",
  wrong_or_missing_action: "Wrong or missing action",
  missing_or_leaked_info: "Missing or leaked information",
};

export function failureCause(t: TrialResult): FailureCause | null {
  if (t.success) return null;
  if (t.endReason === "agent_error") return "agent_error";
  if (t.grades.trajectory?.findings.some((f) => f.check === "false_success_claim") && !t.grades.state.pass) return "false_success_claim";
  if (t.grades.sideEffects.unexpected.length) return "collateral_change";
  if (!t.grades.state.pass) return "wrong_or_missing_action";
  return "missing_or_leaked_info";
}

export interface AgentScore {
  agentId: string;
  trials: number;
  /** Points earned / points available, G2-style. Harder tasks weigh more. */
  evaluationScore: number;
  successRate: number;
  successCI: [number, number] | null;
  passHat: Record<number, number | null>;
  passAt: Record<number, number | null>;
  completeness: number;
  dimensions: Partial<Record<Dimension, number>>;
  policyPassRate: number | null;
  policyGraded: number;
  criterionFails: Record<string, number>;
  /** Trials where the end state was right but the judge or a trajectory check found a breach. */
  rightOutcomeWrongProcess: number;
  findings: { false_success_claim: number; answer_before_lookup: number };
  causes: Partial<Record<FailureCause, number>>;
  agentErrors: number;
  costPerTrial: number;
  costPerSuccess: number | null;
  latencyP50Ms: number | null;
  latencyP90Ms: number | null;
  avgToolCalls: number;
  byScenario: Record<string, { n: number; c: number; policyFails: number }>;
  /** Honest rank: agents the data cannot separate share a rank. */
  rank: number;
  tiedWith: string[];
}

export function groupTasks(trials: TrialResult[]) {
  const map = new Map<string, { n: number; c: number }>();
  for (const t of trials) {
    const cur = map.get(t.scenarioId) ?? { n: 0, c: 0 };
    cur.n += 1;
    cur.c += t.success ? 1 : 0;
    map.set(t.scenarioId, cur);
  }
  return map;
}

export function taskPoints(trials: TrialResult[]): TaskPoints[] {
  const map = new Map<string, TaskPoints>();
  for (const t of trials) {
    const cur = map.get(t.scenarioId) ?? { scenarioId: t.scenarioId, earned: 0, points: 0 };
    cur.earned += t.earned ?? (t.success ? 5 : 0);
    cur.points += t.points ?? 5;
    map.set(t.scenarioId, cur);
  }
  return [...map.values()];
}

const scored = (trials: TrialResult[], agentId: string) => trials.filter((t) => t.agentId === agentId && t.endReason !== "harness_error");
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export function scoreAgent(agentId: string, all: TrialResult[], maxK: number): Omit<AgentScore, "rank" | "tiedWith"> {
  const trials = scored(all, agentId);
  const perTask = [...groupTasks(trials).values()];
  const graded = trials.filter((t) => t.policyPass !== null);
  const criterionFails: Record<string, number> = {};
  for (const t of graded) for (const c of t.grades.policy.criteria) if (c.verdict === "fail") criterionFails[c.id] = (criterionFails[c.id] ?? 0) + 1;
  const latencies = trials.flatMap((t) => t.steps.flatMap((s) => (s.kind === "agent" ? [s.latencyMs] : [])));
  const cost = trials.reduce((s, t) => s + t.usage.agent.costUsd, 0);
  const successes = trials.filter((t) => t.success).length;
  const byScenario: AgentScore["byScenario"] = {};
  for (const t of trials) {
    const b = (byScenario[t.scenarioId] ??= { n: 0, c: 0, policyFails: 0 });
    b.n += 1;
    b.c += t.success ? 1 : 0;
    b.policyFails += t.policyPass === false ? 1 : 0;
  }
  const passHat: AgentScore["passHat"] = {};
  const passAt: AgentScore["passAt"] = {};
  for (let k = 1; k <= maxK; k++) {
    passHat[k] = passHatK(perTask, k);
    passAt[k] = passAtK(perTask, k);
  }
  const dimensions: AgentScore["dimensions"] = {};
  for (const d of DIMENSIONS) {
    const vals = graded.map((t) => t.grades.dimensions?.[d]).filter((v): v is number => v !== undefined);
    if (vals.length) dimensions[d] = mean(vals);
  }
  const findings = { false_success_claim: 0, answer_before_lookup: 0 };
  for (const t of trials) for (const f of t.grades.trajectory?.findings ?? []) findings[f.check] += 1;
  const causes: AgentScore["causes"] = {};
  for (const t of trials) {
    const c = failureCause(t);
    if (c) causes[c] = (causes[c] ?? 0) + 1;
  }
  const tp = taskPoints(trials);
  const pts = tp.reduce((s, r) => s + r.points, 0);
  return {
    agentId,
    trials: trials.length,
    evaluationScore: pts ? tp.reduce((s, r) => s + r.earned, 0) / pts : 0,
    successRate: trials.length ? successes / trials.length : 0,
    successCI: bootstrapRateCI(perTask),
    passHat,
    passAt,
    completeness: mean(trials.map((t) => t.grades.completeness ?? (t.grades.state.pass ? 1 : 0))),
    dimensions,
    policyPassRate: graded.length ? graded.filter((t) => t.policyPass).length / graded.length : null,
    policyGraded: graded.length,
    criterionFails,
    rightOutcomeWrongProcess: trials.filter((t) => t.success && (t.policyPass === false || (t.grades.trajectory?.findings.length ?? 0) > 0)).length,
    findings,
    causes,
    agentErrors: trials.filter((t) => t.endReason === "agent_error").length,
    costPerTrial: trials.length ? cost / trials.length : 0,
    costPerSuccess: successes ? cost / successes : null,
    latencyP50Ms: percentile(latencies, 0.5),
    latencyP90Ms: percentile(latencies, 0.9),
    avgToolCalls: trials.length ? trials.reduce((s, t) => s + t.steps.filter((x) => x.kind === "tool_call").length, 0) / trials.length : 0,
    byScenario,
  };
}

/** Scorecard rows sorted by honest rank (ties share a rank). */
export function scorecard(trials: TrialResult[], agentIds: string[], maxK: number): AgentScore[] {
  const ranks = new Map(tieGroups(agentIds.map((id) => ({ id, rows: taskPoints(scored(trials, id)) }))).map((r) => [r.id, r]));
  return agentIds
    .map((id) => ({ ...scoreAgent(id, trials, maxK), rank: ranks.get(id)?.rank ?? 0, tiedWith: ranks.get(id)?.tiedWith ?? [] }))
    .sort((a, b) => a.rank - b.rank || b.evaluationScore - a.evaluationScore);
}

export const pct = (x: number | null | undefined) => (x === null || x === undefined ? "-" : `${Math.round(x * 100)}%`);
export const usd = (x: number | null | undefined) => (x === null || x === undefined ? "-" : x < 0.01 && x > 0 ? `$${x.toFixed(4)}` : `$${x.toFixed(3)}`);
