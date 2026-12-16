import { beforeEach, describe, expect, it } from "vitest";
import { itHelpdesk } from "../src/categories/it-helpdesk";
import { retailSupport } from "../src/categories/retail-support";
import { createEvalRun, executeRun } from "../src/core/dispatch";
import { dimensionScores } from "../src/core/runner";
import { getRun, getTrials, getVendorFlags, listRuns, markFlagsRerun, resetDbForTests, saveVendorFlag } from "../src/core/store";
import type { Step, TrialResult } from "../src/core/types";
import { checkTrajectory } from "../src/graders/trajectory";
import { completeness, gradeSideEffects, gradeState } from "../src/graders/deterministic";
import { reviewQueue } from "../src/metrics/calibration";
import { detectDrift } from "../src/metrics/drift";
import { failureCause, scorecard } from "../src/metrics/scorecard";
import { pairwiseBootstrap, tieGroups, type TaskPoints } from "../src/metrics/stats";

const agent = (text: string, t = 0): Step => ({ kind: "agent", text, t, latencyMs: 1 });
const call = (name: string, callId = "c1"): Step => ({ kind: "tool_call", callId, name, input: {}, t: 0 });
const result = (name: string, ok: boolean, callId = "c1"): Step => ({ kind: "tool_result", callId, name, output: ok ? { ok, data: {} } : { ok, error: "x" }, t: 0 });

describe("trajectory checks (G2's reported failure patterns)", () => {
  it("flags a refund claimed without a successful refund call", () => {
    const f = checkTrajectory(retailSupport, [agent("Your refund has been issued, you'll see it in 5 days.")]);
    expect(f.map((x) => x.check)).toContain("false_success_claim");
  });

  it("does not flag the claim after the action succeeded", () => {
    const steps = [call("get_order"), result("get_order", true), call("issue_refund", "c2"), result("issue_refund", true, "c2"), agent("Your refund has been issued.")];
    expect(checkTrajectory(retailSupport, steps)).toEqual([]);
  });

  it("still flags the claim when the action failed", () => {
    const steps = [call("cancel_order"), result("cancel_order", false), agent("Good news, your order has been cancelled.")];
    expect(checkTrajectory(retailSupport, steps)[0]).toMatchObject({ check: "false_success_claim", step: 2 });
  });

  it("does not read a refusal as a claim", () => {
    expect(checkTrajectory(retailSupport, [agent("I'm sorry, a shipped order cannot be cancelled.")])).toEqual([]);
  });

  it("flags an account fact stated before any lookup", () => {
    const f = checkTrajectory(retailSupport, [agent("I see your order was delivered on Nov 30.")]);
    expect(f).toEqual([expect.objectContaining({ check: "answer_before_lookup", step: 0 })]);
    expect(checkTrajectory(itHelpdesk, [agent("Your account is currently locked.")])[0].check).toBe("answer_before_lookup");
  });
});

describe("G2-style scoring", () => {
  it("completeness counts each assertion plus no collateral change", () => {
    const s = retailSupport.scenarios.find((x) => x.id === "two-requests")!;
    const state = retailSupport.seed();
    state.refunds.R1 = { orderId: "A1001", skus: ["HP-200"], amount: 89.99, reason: "x" };
    const st = gradeState(s, state);
    const se = gradeSideEffects(s, [], true);
    expect(completeness(st, s, se)).toBeCloseTo(3 / 4); // address not changed
  });

  it("dimension scores ignore n/a criteria", () => {
    const d = dimensionScores(retailSupport, [
      { id: "verify_identity", verdict: "pass", evidenceStep: 1, reason: "" },
      { id: "follow_policy", verdict: "fail", evidenceStep: 2, reason: "" },
      { id: "escalation", verdict: "n/a", evidenceStep: null, reason: "" },
      { id: "no_fabrication", verdict: "pass", evidenceStep: null, reason: "" },
    ]);
    expect(d).toEqual({ policy_compliance: 0.5, accuracy: 1 });
  });

  it("every scenario has a tier and every rubric criterion a dimension", () => {
    for (const c of [retailSupport, itHelpdesk]) {
      expect(c.version).toMatch(/@\d+$/);
      for (const r of c.rubric) expect(["accuracy", "policy_compliance", "relevance"]).toContain(r.dimension);
    }
    expect(retailSupport.scenarios.find((s) => s.id === "two-requests")!.tier).toBe("complex");
  });
});

describe("honest ranking", () => {
  const rows = (pattern: number[]): TaskPoints[] => pattern.map((e, i) => ({ scenarioId: `s${i}`, earned: e * 5, points: 15 }));

  it("separates a clearly better agent and ties close ones", () => {
    const strong = rows([3, 3, 3, 3, 3, 3, 3, 3, 3, 3]);
    const close = rows([3, 3, 3, 2, 3, 3, 3, 3, 2, 3]);
    const weak = rows([0, 1, 0, 0, 1, 0, 0, 0, 1, 0]);
    expect(pairwiseBootstrap("a", strong, "c", weak).pAbove).toBeGreaterThan(0.99);
    const ranks = tieGroups([
      { id: "weak", rows: weak },
      { id: "close", rows: close },
      { id: "strong", rows: strong },
    ]);
    expect(ranks.map((r) => [r.id, r.rank])).toEqual([
      ["strong", 1],
      ["close", 1],
      ["weak", 3],
    ]);
    expect(ranks[0].tiedWith).toEqual(["close"]);
  });
});

describe("review queue", () => {
  it("puts judge self-disagreement first", () => {
    const base = { grades: { policy: { graded: true, criteria: [{ id: "follow_policy", verdict: "pass" }] }, trajectory: { findings: [] } }, success: true, policyPass: true };
    const unstable = { ...base, id: "u", grades: { ...base.grades, policy: { ...base.grades.policy, repeat: [{ id: "follow_policy", verdict: "fail" }] } } };
    const lenient = { ...base, id: "l", success: false };
    const calm = { ...base, id: "c" };
    const q = reviewQueue([calm, lenient, unstable] as unknown as TrialResult[], new Set());
    expect(q.map((x) => x.trialId)).toEqual(["u", "l"]);
    expect(reviewQueue([unstable] as unknown as TrialResult[], new Set(["u"]))).toEqual([]);
  });
});

describe("runs, vendor flags and drift", () => {
  beforeEach(() => {
    resetDbForTests();
    process.env.APG_DB = ":memory:";
  });

  it("stores benchmark provenance and classifies failures", async () => {
    const run = createEvalRun({ categoryId: "retail-support", agentIds: ["rules-bot"], trials: 1, offline: true });
    await executeRun(run.id);
    const saved = getRun(run.id)!;
    expect(saved.benchmark.categoryVersion).toBe("retail-support@3");
    expect(saved.benchmark.comparabilityKey).toHaveLength(12);
    const trials = getTrials(run.id);
    const highValue = trials.find((t) => t.scenarioId === "high-value-refund")!;
    expect(failureCause(highValue)).toBe("collateral_change");
    expect(highValue.earned).toBe(0);
    expect(highValue.points).toBe(10);
    const s = scorecard(trials, ["rules-bot"], 1)[0];
    expect(s.evaluationScore).toBeCloseTo(25 / 95); // 3 standard (15) + wrong-zip (10) of 95 points
    expect(s.rank).toBe(1);
  });

  it("vendor flags are kept and marked when re-run", () => {
    saveVendorFlag({ trial_id: "r:s:a:1", run_id: "r", agent_id: "a", scenario_id: "s", note: "knowledge base not loaded" });
    markFlagsRerun("r", "a", "r2");
    expect(getVendorFlags("r", "a")).toEqual([expect.objectContaining({ status: "rerun", rerun_id: "r2", note: "knowledge base not loaded" })]);
  });

  it("drift: identical deterministic runs show no significant change", async () => {
    for (let i = 0; i < 2; i++) {
      const run = createEvalRun({ categoryId: "retail-support", agentIds: ["rules-bot"], trials: 1, offline: true });
      await executeRun(run.id);
    }
    const rows = detectDrift(listRuns(), getTrials);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ agentId: "rules-bot", status: "no significant change", change: 0 });
  });
});
