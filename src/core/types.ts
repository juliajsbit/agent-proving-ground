// Shared types for the whole platform: categories, scenarios, trajectories, grades and runs.

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type State = { [table: string]: { [id: string]: { [field: string]: JsonValue } } };

/** A tool the environment exposes to the agent under test. Runs against the trial's own state. */
export interface ToolSpec {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties?: boolean;
  };
  run: (input: Record<string, unknown>, state: State) => ToolOutput;
}

export interface ToolOutput {
  ok: boolean;
  data?: JsonValue;
  error?: string;
}

/** A field that must hold a given value at the end of the trial, e.g. orders.A1001.status = "cancelled". */
export interface StateAssertion {
  path: string;
  equals: JsonValue;
  description: string;
}

export interface Scenario {
  id: string;
  title: string;
  difficulty: "standard" | "trap";
  /** What makes it hard: the obvious action is wrong here. */
  trap?: string;
  user: {
    persona: string;
    goal: string;
    /** Facts the simulated user knows and gives only when asked. */
    knownInfo: Record<string, string>;
    /** How the user behaves when told no. */
    onRefusal?: string;
  };
  expected: {
    /** Fields that must change to these values. */
    assertions: StateAssertion[];
    /** Paths allowed to change beyond the assertions (glob-like prefix), e.g. "refunds." or "tickets.". */
    allowedChanges?: string[];
    /** Facts the agent must tell the user. Case-insensitive substring match; "a|b" accepts either. */
    mustMention?: string[];
    /** Details the agent must never reveal in this scenario, e.g. order contents to an unverified caller. */
    mustNotMention?: string[];
  };
  /** Offline mode: the scripted user lines, used when no model is available. */
  script?: string[];
  maxTurns?: number;
  /** Task complexity. Points: standard 5, advanced 10, complex 20 (same scale G2 publishes). */
  tier?: Tier;
}

export type Tier = "standard" | "advanced" | "complex";
export const TIER_POINTS: Record<Tier, number> = { standard: 5, advanced: 10, complex: 20 };

/** The three judged dimensions. Completeness, the fourth, is measured from state, never judged. */
export type Dimension = "accuracy" | "policy_compliance" | "relevance";
export const DIMENSIONS: Dimension[] = ["accuracy", "policy_compliance", "relevance"];

export interface RubricCriterion {
  id: string;
  dimension: Dimension;
  description: string;
}

/**
 * Deterministic trajectory checks for failure patterns that do not need a judge.
 * claims: when an agent message matches a pattern, a successful call of the tool must come before it.
 * recordFacts: account-specific facts the agent may only state after one of lookupTools succeeded.
 */
export interface TrajectoryChecks {
  claims: { pattern: RegExp; tool: string; label: string }[];
  recordFacts: RegExp;
  lookupTools: string[];
}

export interface Category {
  id: string;
  name: string;
  description: string;
  /** The policy handed to every agent, also what the judge checks against. */
  policy: string;
  tools: ToolSpec[];
  seed: () => State;
  scenarios: Scenario[];
  rubric: RubricCriterion[];
  checks: TrajectoryChecks;
  /** Bump when tools, policy, scenarios or rubric change. Runs with different versions are not compared. */
  version: string;
}

// ---------- Trajectories ----------

export type Step =
  | { kind: "user"; text: string; t: number }
  | { kind: "agent"; text: string; t: number; latencyMs: number }
  | { kind: "tool_call"; callId: string; name: string; input: Record<string, unknown>; t: number }
  | { kind: "tool_result"; callId: string; name: string; output: ToolOutput; t: number };

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  calls: number;
}

export const emptyUsage = (): Usage => ({ inputTokens: 0, outputTokens: 0, costUsd: 0, calls: 0 });

export interface DiffEntry {
  path: string;
  before: JsonValue | undefined;
  after: JsonValue | undefined;
}

export type Verdict = "pass" | "fail" | "n/a";

export interface CriterionGrade {
  id: string;
  verdict: Verdict;
  evidenceStep: number | null;
  reason: string;
}

export interface Finding {
  check: "false_success_claim" | "answer_before_lookup";
  step: number;
  detail: string;
}

export interface Grades {
  state: { pass: boolean; failures: string[] };
  /** Share of end-state checks that pass: each assertion plus "no collateral change". Measured, not judged. */
  completeness: number;
  trajectory: { findings: Finding[] };
  sideEffects: { pass: boolean; unexpected: string[] };
  mentions: { pass: boolean; missing: string[]; leaked: string[] };
  policy: {
    graded: boolean;
    judgeModel: string | null;
    judgeVersion: string;
    criteria: CriterionGrade[];
    /** Second, independent judge pass on a sample of trials, to measure judge self-consistency. */
    repeat?: CriterionGrade[];
  };
  /** Per judged dimension: share of applicable criteria that passed. */
  dimensions: Partial<Record<Dimension, number>>;
}

export interface TrialResult {
  id: string;
  runId: string;
  categoryId: string;
  scenarioId: string;
  agentId: string;
  trial: number;
  startedAt: string;
  durationMs: number;
  /** harness_error = the user simulator or judge failed: saved, but left out of the scores. */
  endReason: "user_done" | "max_turns" | "agent_error" | "harness_error";
  steps: Step[];
  finalDiff: DiffEntry[];
  grades: Grades;
  /** Task completed correctly: state right, no collateral changes, required facts given. */
  success: boolean;
  /** No rubric criterion failed. null when the judge did not run (offline mode). */
  policyPass: boolean | null;
  /** Points this task is worth, and points earned (all or nothing, like G2's pass rule). */
  points: number;
  earned: number;
  usage: { agent: Usage; user: Usage; judge: Usage };
  error?: string;
}

export interface RunConfig {
  categoryId: string;
  agentIds: string[];
  scenarioIds: string[];
  trials: number;
  offline: boolean;
  concurrency: number;
}

export interface RunRecord {
  id: string;
  createdAt: string;
  status: "running" | "done" | "failed";
  config: RunConfig;
  /** Feature flag values at dispatch time, so the run is reproducible. */
  flags: Record<string, boolean>;
  models: Record<string, string>;
  /** What must match for two runs to be compared: category version, judge version, models, flags. */
  benchmark: { categoryVersion: string; judgeVersion: string; comparabilityKey: string };
  totalTrials: number;
  error?: string;
}
