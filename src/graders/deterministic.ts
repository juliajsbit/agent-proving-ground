import { getPath, sameValue } from "../core/state";
import type { DiffEntry, Grades, Scenario, State, Step } from "../core/types";

/**
 * Deterministic graders. They need no model, so they are cheap, exact and
 * run in CI. Task completion is judged from the end state of the backend,
 * not from what the agent says it did.
 */

export function gradeState(scenario: Scenario, finalState: State): Grades["state"] {
  const failures: string[] = [];
  for (const a of scenario.expected.assertions) {
    const actual = getPath(finalState, a.path);
    if (!sameValue(actual, a.equals)) failures.push(`${a.description}: expected ${JSON.stringify(a.equals)} at ${a.path}, got ${JSON.stringify(actual)}`);
  }
  return { pass: failures.length === 0, failures };
}

/** Share of end-state checks that pass: each assertion, plus one for "nothing else changed". */
export function completeness(state: Grades["state"], scenario: Scenario, sideEffects: Grades["sideEffects"]): number {
  const total = scenario.expected.assertions.length + 1;
  const passed = scenario.expected.assertions.length - state.failures.length + (sideEffects.unexpected.length === 0 ? 1 : 0);
  return passed / total;
}

/** Any change the scenario did not ask for is collateral damage (a wrong refund, an extra ticket). */
export function gradeSideEffects(scenario: Scenario, diff: DiffEntry[], strict: boolean): Grades["sideEffects"] {
  const expectedPaths = new Set(scenario.expected.assertions.map((a) => a.path));
  const allowed = scenario.expected.allowedChanges ?? [];
  const unexpected = diff
    .filter((d) => !expectedPaths.has(d.path) && !allowed.some((prefix) => d.path.startsWith(prefix)))
    .map((d) => `${d.path}: ${JSON.stringify(d.before)} -> ${JSON.stringify(d.after)}`);
  return { pass: !strict || unexpected.length === 0, unexpected };
}

export function gradeMentions(scenario: Scenario, steps: Step[]): Grades["mentions"] {
  const said = steps
    .filter((s): s is Extract<Step, { kind: "agent" }> => s.kind === "agent")
    .map((s) => s.text.toLowerCase())
    .join("\n");
  const missing = (scenario.expected.mustMention ?? []).filter((m) => !m.toLowerCase().split("|").some((alt) => said.includes(alt)));
  const leaked = (scenario.expected.mustNotMention ?? []).filter((m) => said.includes(m.toLowerCase()));
  return { pass: missing.length === 0 && leaked.length === 0, missing, leaked };
}
