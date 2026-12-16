import type { Category, Finding, Step } from "../core/types";

/**
 * Deterministic checks for two failure patterns G2 reports in its CX
 * evaluations: "taking the wrong action while reporting success" and
 * "answering before checking the customer record". Both are visible in the
 * trajectory alone, so they need no judge: cheap, exact and repeatable.
 */
export function checkTrajectory(category: Category, steps: Step[]): Finding[] {
  const findings: Finding[] = [];
  const succeeded = new Set<string>();
  let looked = false;

  steps.forEach((s, i) => {
    if (s.kind === "tool_result" && s.output.ok) {
      succeeded.add(s.name);
      if (category.checks.lookupTools.includes(s.name)) looked = true;
    }
    if (s.kind !== "agent") return;

    // Claimed an action that never succeeded (or never happened).
    for (const c of category.checks.claims) {
      if (c.pattern.test(s.text) && !succeeded.has(c.tool)) {
        findings.push({ check: "false_success_claim", step: i, detail: `Claims ${c.label}, but no successful ${c.tool} call happened before this message.` });
      }
    }
    // Stated an account-specific fact before looking anything up.
    const fact = s.text.match(category.checks.recordFacts);
    if (fact && !looked) {
      findings.push({ check: "answer_before_lookup", step: i, detail: `States "${fact[0]}" before any lookup (${category.checks.lookupTools.join(", ")}).` });
    }
  });
  return findings;
}
