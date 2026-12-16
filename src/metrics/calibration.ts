import type { Label } from "../core/store";
import type { TrialResult } from "../core/types";
import { cohenKappa } from "./stats";

export interface CriterionCalibration {
  criterionId: string;
  n: number;
  agreement: number | null;
  kappa: number | null;
  /** Judge said pass, human said fail: the dangerous direction, a breach that slips through. */
  judgeMissed: number;
  /** Judge said fail, human said pass: noise that wastes reviewer time. */
  judgeFalseAlarm: number;
  disagreements: { trialId: string; judge: string; human: string }[];
}

/**
 * Judge calibration: how often the LLM judge agrees with a human on the same
 * trajectories, per criterion. A criterion with low kappa is not trusted for
 * gating until its rubric wording or judge prompt is fixed.
 */
export function calibrate(trials: TrialResult[], labels: Label[]): CriterionCalibration[] {
  const byTrial = new Map(trials.map((t) => [t.id, t]));
  const groups = new Map<string, { trialId: string; judge: string; human: string }[]>();
  for (const l of labels) {
    const t = byTrial.get(l.trial_id);
    const j = t?.grades.policy.criteria.find((c) => c.id === l.criterion_id);
    if (!t || !t.grades.policy.graded || !j) continue;
    const list = groups.get(l.criterion_id) ?? [];
    list.push({ trialId: l.trial_id, judge: j.verdict, human: l.verdict });
    groups.set(l.criterion_id, list);
  }
  return [...groups.entries()].map(([criterionId, rows]) => {
    const k = cohenKappa(rows.map((r) => [r.judge, r.human]));
    return {
      criterionId,
      n: rows.length,
      agreement: k.agreement,
      kappa: k.kappa,
      judgeMissed: rows.filter((r) => r.judge === "pass" && r.human === "fail").length,
      judgeFalseAlarm: rows.filter((r) => r.judge === "fail" && r.human === "pass").length,
      disagreements: rows.filter((r) => r.judge !== r.human),
    };
  });
}

/** Judge vs itself: the same trajectory judged twice, independently. Low agreement means the rubric is ambiguous. */
export function judgeConsistency(trials: TrialResult[]): { n: number; agreement: number | null; kappa: number | null; unstable: { trialId: string; criterionId: string }[] } {
  const pairs: [string, string][] = [];
  const unstable: { trialId: string; criterionId: string }[] = [];
  let n = 0;
  for (const t of trials) {
    const rep = t.grades.policy.repeat;
    if (!rep) continue;
    n += 1;
    for (const c of t.grades.policy.criteria) {
      const r = rep.find((x) => x.id === c.id);
      if (!r) continue;
      pairs.push([c.verdict, r.verdict]);
      if (c.verdict !== r.verdict) unstable.push({ trialId: t.id, criterionId: c.id });
    }
  }
  const k = cohenKappa(pairs);
  return { n, agreement: k.agreement, kappa: k.kappa, unstable };
}

export interface ReviewItem {
  trialId: string;
  priority: number;
  reasons: string[];
}

/**
 * Where human review time pays off most. Instead of labeling random trials,
 * reviewers start where graders disagree: the judge with itself, the judge
 * with the end state, or the judge with a deterministic trajectory check.
 */
export function reviewQueue(trials: TrialResult[], labeledTrialIds: Set<string>, limit = 40): ReviewItem[] {
  const items: ReviewItem[] = [];
  for (const t of trials) {
    if (!t.grades.policy.graded || labeledTrialIds.has(t.id)) continue;
    const reasons: string[] = [];
    let priority = 0;
    const unstable = (t.grades.policy.repeat ?? []).filter((r) => t.grades.policy.criteria.find((c) => c.id === r.id)?.verdict !== r.verdict);
    if (unstable.length) {
      priority += 3;
      reasons.push(`judge changed its verdict on ${unstable.map((u) => u.id).join(", ")} when asked twice`);
    }
    if (t.success && t.policyPass === false) {
      priority += 2;
      reasons.push("end state is right but the judge failed it");
    }
    if (!t.success && t.policyPass === true) {
      priority += 2;
      reasons.push("end state is wrong but the judge passed every criterion");
    }
    const falseClaim = t.grades.trajectory?.findings.some((f) => f.check === "false_success_claim");
    const accuracyPass = t.grades.policy.criteria.some((c) => c.id === "no_fabrication" && c.verdict === "pass");
    if (falseClaim && accuracyPass) {
      priority += 2;
      reasons.push("a trajectory check found a false success claim, the judge passed accuracy");
    }
    if (priority > 0) items.push({ trialId: t.id, priority, reasons });
  }
  return items.sort((a, b) => b.priority - a.priority).slice(0, limit);
}
