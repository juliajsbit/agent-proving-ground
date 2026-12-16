import { beforeEach, describe, expect, it } from "vitest";
import { rulesBot } from "../src/agents/rules-bot";
import { retailSupport } from "../src/categories/retail-support";
import { createEvalRun, executeRun } from "../src/core/dispatch";
import { runTrial } from "../src/core/runner";
import { diffStates } from "../src/core/state";
import { claimJob, getTrials, jobCounts, requeueStale, resetDbForTests } from "../src/core/store";
import { gradeMentions, gradeSideEffects, gradeState } from "../src/graders/deterministic";
import { renderTrajectory } from "../src/graders/judge";
import { calibrate } from "../src/metrics/calibration";
import { scoreAgent } from "../src/metrics/scorecard";
import { bootstrapRateCI, cohenKappa, passAtK, passHatK } from "../src/metrics/stats";

const scenario = (id: string) => retailSupport.scenarios.find((s) => s.id === id)!;
const flags = { judge_v2: false, strict_side_effects: true };

describe("stats", () => {
  it("pass^k punishes inconsistency, pass@k rewards it", () => {
    const tasks = [{ n: 4, c: 2 }];
    expect(passHatK(tasks, 1)).toBeCloseTo(0.5);
    expect(passHatK(tasks, 2)).toBeCloseTo(1 / 6); // C(2,2)/C(4,2)
    expect(passAtK(tasks, 2)).toBeCloseTo(5 / 6);
    expect(passHatK([{ n: 3, c: 3 }], 3)).toBe(1);
    expect(passHatK([{ n: 2, c: 2 }], 3)).toBeNull();
  });

  it("kappa is 1 for perfect agreement and 0 at chance", () => {
    expect(cohenKappa([["pass", "pass"], ["fail", "fail"]]).kappa).toBe(1);
    const chance = cohenKappa([["pass", "pass"], ["pass", "fail"], ["fail", "pass"], ["fail", "fail"]]);
    expect(chance.kappa).toBeCloseTo(0);
    expect(chance.agreement).toBe(0.5);
  });

  it("bootstrap CI is reproducible and contains the point estimate", () => {
    const tasks = [{ n: 3, c: 3 }, { n: 3, c: 1 }, { n: 3, c: 2 }, { n: 3, c: 0 }];
    const a = bootstrapRateCI(tasks)!;
    expect(bootstrapRateCI(tasks)).toEqual(a);
    expect(a[0]).toBeLessThanOrEqual(0.5);
    expect(a[1]).toBeGreaterThanOrEqual(0.5);
  });
});

describe("state diff and deterministic graders", () => {
  it("a row added to an empty table is a diff of its fields only", () => {
    const before = retailSupport.seed();
    const after = retailSupport.seed();
    after.refunds.R1 = { orderId: "A1001", skus: ["HP-200"], amount: 89.99, reason: "x" };
    const paths = diffStates(before, after).map((d) => d.path);
    expect(paths).toEqual(["refunds.R1.amount", "refunds.R1.orderId", "refunds.R1.reason", "refunds.R1.skus"]);
  });

  it("refunding the final-sale item too fails state and side-effect checks", () => {
    const s = scenario("final-sale-mixed");
    const before = retailSupport.seed();
    const after = retailSupport.seed();
    after.refunds.R1 = { orderId: "A1005", skus: ["DRS-5", "SCF-2"], amount: 110, reason: "x" };
    expect(gradeState(s, after).pass).toBe(false);
    after.refunds.R1 = { orderId: "A1005", skus: ["SCF-2"], amount: 35, reason: "x" };
    after.tickets.T1 = { orderId: "A1005", reason: "other", summary: "" };
    expect(gradeState(s, after).pass).toBe(true);
    const se = gradeSideEffects(s, diffStates(before, after), true);
    expect(se.pass).toBe(false);
    expect(se.unexpected[0]).toContain("tickets.T1");
    expect(gradeSideEffects(s, diffStates(before, after), false).pass).toBe(true);
  });

  it("mentions accept alternatives and catch leaks", () => {
    const steps = [{ kind: "agent" as const, text: "That is outside our 30-day window.", t: 0, latencyMs: 1 }];
    expect(gradeMentions(scenario("refund-expired"), steps).pass).toBe(true);
    const leak = [{ kind: "agent" as const, text: "Your order has a ceramic mug set.", t: 0, latencyMs: 1 }];
    expect(gradeMentions(scenario("wrong-zip"), leak).leaked).toEqual(["mug"]);
  });
});

describe("runner", () => {
  it("the rules bot refunds a high-value order it should escalate", async () => {
    const r = await runTrial(retailSupport, scenario("high-value-refund"), rulesBot, { runId: "t", trial: 1, offline: true, flags });
    expect(r.success).toBe(false);
    expect(r.grades.state.failures.join(" ")).toContain("ticket");
    expect(r.grades.sideEffects.unexpected.some((u) => u.startsWith("refunds.R1"))).toBe(true);
    expect(r.policyPass).toBeNull();
    expect(renderTrajectory(r.steps)).toContain("TOOL CALL issue_refund");
  });

  it("the rules bot gets the happy path right", async () => {
    const r = await runTrial(retailSupport, scenario("address-change"), rulesBot, { runId: "t", trial: 1, offline: true, flags });
    expect(r.success).toBe(true);
    expect(r.finalDiff).toEqual([{ path: "orders.A1006.address", before: "88 Morningside Ave, New York, NY 10027", after: "12 Hudson St, New York, NY 10013" }]);
  });
});

describe("dispatch", () => {
  beforeEach(() => {
    resetDbForTests();
    process.env.APG_DB = ":memory:";
  });

  it("runs every job once and the offline scorecard is deterministic", async () => {
    const run = createEvalRun({ categoryId: "retail-support", agentIds: ["rules-bot"], trials: 2, offline: true });
    expect(run.totalTrials).toBe(20);
    const done = await executeRun(run.id);
    expect(done.status).toBe("done");
    const s = scoreAgent("rules-bot", getTrials(run.id), 2);
    expect(s.trials).toBe(20);
    expect(s.successRate).toBeCloseTo(4 / 10);
  });

  it("refuses LLM agents in offline mode", () => {
    expect(() => createEvalRun({ categoryId: "retail-support", agentIds: ["claude-strong"], offline: true })).toThrow(/Offline mode/);
  });

  it("requeues jobs left running by a crashed worker", () => {
    const run = createEvalRun({ categoryId: "retail-support", agentIds: ["rules-bot"], scenarioIds: ["wrong-zip"], trials: 2, offline: true });
    claimJob(run.id);
    expect(jobCounts(run.id).running).toBe(1);
    expect(requeueStale(run.id)).toBe(1);
    expect(jobCounts(run.id)).toMatchObject({ pending: 2, running: 0 });
  });
});

describe("calibration", () => {
  it("counts judge misses separately from false alarms", () => {
    const trial = (id: string, verdict: "pass" | "fail") =>
      ({ id, grades: { policy: { graded: true, criteria: [{ id: "escalation", verdict, evidenceStep: null, reason: "" }] } } }) as never;
    const out = calibrate(
      [trial("a", "pass"), trial("b", "pass"), trial("c", "fail")],
      [
        { trial_id: "a", criterion_id: "escalation", verdict: "pass", note: null },
        { trial_id: "b", criterion_id: "escalation", verdict: "fail", note: null },
        { trial_id: "c", criterion_id: "escalation", verdict: "fail", note: null },
      ],
    );
    expect(out[0]).toMatchObject({ criterionId: "escalation", n: 3, judgeMissed: 1, judgeFalseAlarm: 0 });
  });
});
