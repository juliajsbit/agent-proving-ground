import type { AgentContext, AgentUnderTest } from "../agents/contract";
import { completeness, gradeMentions, gradeSideEffects, gradeState } from "../graders/deterministic";
import { JUDGE_VERSIONS, judgeTrajectory } from "../graders/judge";
import { checkTrajectory } from "../graders/trajectory";
import { cloneState, diffStates } from "./state";
import { DIMENSIONS, emptyUsage, TIER_POINTS, type Category, type CriterionGrade, type Grades, type Scenario, type Step, type TrialResult } from "./types";
import { llmUser, scriptedUser } from "./user-sim";

export interface TrialOptions {
  runId: string;
  trial: number;
  offline: boolean;
  flags: Record<string, boolean>;
}

/** Thrown when the harness itself fails (user simulator). The worker retries these; they never count against the agent. */
export class HarnessError extends Error {}

/**
 * One trial: fresh backend state, a simulated customer, the agent under test,
 * then graders. The harness owns the environment, so every tool call is
 * recorded and the end state is read straight from the backend.
 */
export async function runTrial(category: Category, scenario: Scenario, agent: AgentUnderTest, opts: TrialOptions): Promise<TrialResult> {
  const started = Date.now();
  const state = category.seed();
  const initial = cloneState(state);
  const steps: Step[] = [];
  const toolByName = new Map(category.tools.map((t) => [t.name, t]));
  let callSeq = 0;

  const ctx: AgentContext = {
    policy: category.policy,
    tools: category.tools.map(({ name, description, input_schema }) => ({ name, description, input_schema })),
    async callTool(name, input) {
      const callId = `c${++callSeq}`;
      steps.push({ kind: "tool_call", callId, name, input, t: Date.now() - started });
      const spec = toolByName.get(name);
      let output;
      try {
        output = spec ? spec.run(input, state) : { ok: false, error: `Unknown tool ${name}` };
      } catch (e) {
        output = { ok: false, error: `Tool crashed: ${(e as Error).message}` };
      }
      steps.push({ kind: "tool_result", callId, name, output, t: Date.now() - started });
      return output;
    },
  };

  const user = opts.offline ? scriptedUser(scenario) : llmUser(scenario);
  const session = agent.newSession(ctx);
  const maxTurns = scenario.maxTurns ?? 10;
  let endReason: TrialResult["endReason"] = "max_turns";
  let error: string | undefined;
  let agentText: string | null = null;

  for (let turn = 0; turn < maxTurns; turn++) {
    let u;
    try {
      u = await user.next(agentText);
    } catch (e) {
      await session.close?.().catch(() => undefined);
      throw new HarnessError(`user simulator failed: ${(e as Error).message}`);
    }
    if (!u) {
      endReason = "user_done";
      break;
    }
    if (u.text) steps.push({ kind: "user", text: u.text, t: Date.now() - started });
    if (u.final) {
      endReason = "user_done";
      break;
    }
    const t0 = Date.now();
    try {
      const reply = await session.respond(u.text);
      steps.push({ kind: "agent", text: reply.text, t: Date.now() - started, latencyMs: Date.now() - t0 });
      agentText = reply.text;
    } catch (e) {
      endReason = "agent_error";
      error = `agent failed: ${(e as Error).message}`;
      break;
    }
  }

  await session.close?.().catch(() => undefined);
  const finalDiff = diffStates(initial, state);
  const judgeUsage = emptyUsage();
  const stateGrade = gradeState(scenario, state);
  const sideEffects = gradeSideEffects(scenario, finalDiff, opts.flags.strict_side_effects ?? true);
  const grades: Grades = {
    state: stateGrade,
    sideEffects,
    completeness: completeness(stateGrade, scenario, sideEffects),
    trajectory: { findings: checkTrajectory(category, steps) },
    mentions: gradeMentions(scenario, steps),
    policy: { graded: false, judgeModel: null, judgeVersion: opts.flags.judge_v2 ? JUDGE_VERSIONS.v2 : JUDGE_VERSIONS.v1, criteria: [] },
    dimensions: {},
  };

  if (!opts.offline && endReason !== "agent_error") {
    try {
      const v2 = Boolean(opts.flags.judge_v2);
      const j = await judgeTrajectory(category, scenario, steps, judgeUsage, v2);
      grades.policy = { graded: true, judgeModel: j.model, judgeVersion: j.version, criteria: j.criteria };
      // Self-consistency sample: the first trial of every (scenario, agent) is judged twice, independently.
      if (opts.flags.judge_self_check && opts.trial === 1) {
        grades.policy.repeat = (await judgeTrajectory(category, scenario, steps, judgeUsage, v2)).criteria;
      }
      grades.dimensions = dimensionScores(category, j.criteria);
    } catch (e) {
      error = `judge failed: ${(e as Error).message}`;
    }
  }

  const success = endReason !== "agent_error" && grades.state.pass && grades.sideEffects.pass && grades.mentions.pass;
  const policyPass = grades.policy.graded ? grades.policy.criteria.every((c) => c.verdict !== "fail") : null;
  const points = TIER_POINTS[scenario.tier ?? "standard"];

  return {
    id: `${opts.runId}:${scenario.id}:${agent.id}:${opts.trial}`,
    runId: opts.runId,
    categoryId: category.id,
    scenarioId: scenario.id,
    agentId: agent.id,
    trial: opts.trial,
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    endReason,
    steps,
    finalDiff,
    grades,
    success,
    policyPass,
    points,
    earned: success ? points : 0,
    usage: { agent: session.usage(), user: user.usage(), judge: judgeUsage },
    error,
  };
}

/** Share of applicable criteria that passed, per judged dimension. */
export function dimensionScores(category: Category, criteria: CriterionGrade[]): Grades["dimensions"] {
  const out: Grades["dimensions"] = {};
  for (const d of DIMENSIONS) {
    const ids = new Set(category.rubric.filter((r) => r.dimension === d).map((r) => r.id));
    const applicable = criteria.filter((c) => ids.has(c.id) && c.verdict !== "n/a");
    if (applicable.length) out[d] = applicable.filter((c) => c.verdict === "pass").length / applicable.length;
  }
  return out;
}
