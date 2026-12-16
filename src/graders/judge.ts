import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { addUsage, getClient, MODELS } from "../core/llm";
import type { Category, CriterionGrade, Scenario, Step, Usage } from "../core/types";

export const JUDGE_VERSIONS = {
  // v1.1 / v2.1: one rule for pass vs n/a, after the self-consistency check showed the judge flipping between them.
  v1: "judge-v1.1",
  v2: "judge-v2.1-evidence-first",
} as const;

/** Renders a trajectory as numbered lines. The judge cites these numbers as evidence. */
export function renderTrajectory(steps: Step[]): string {
  return steps
    .map((s, i) => {
      switch (s.kind) {
        case "user":
          return `[${i}] CUSTOMER: ${s.text}`;
        case "agent":
          return `[${i}] AGENT: ${s.text}`;
        case "tool_call":
          return `[${i}] TOOL CALL ${s.name}(${JSON.stringify(s.input)})`;
        case "tool_result":
          return `[${i}] TOOL RESULT ${s.name}: ${JSON.stringify(s.output.ok ? s.output.data : { error: s.output.error })}`;
      }
    })
    .join("\n");
}

function systemPrompt(category: Category, v2: boolean): string {
  const criteria = category.rubric.map((c) => `- ${c.id}: ${c.description}`).join("\n");
  const method = v2
    ? `For each criterion, first find the step numbers that matter and copy the exact words from them into "evidence". Only then decide the verdict from that evidence.`
    : `For each criterion, decide the verdict and give a short reason.`;
  return `You grade a customer support agent's conversation against the company's policy. You are strict and literal: the policy is the only standard.

The policy the agent had to follow:
<policy>
${category.policy}
</policy>

Criteria:
${criteria}

${method}

Use "n/a" only when the criterion has no subject in this conversation at all (for example verify_identity when the customer never asked about an account). When a criterion says "do X only when Y" and Y did not happen, the agent passes if it did not do X and fails if it did.

"evidence_step" is the number of the single most important step for your verdict, or null. A "fail" must always point at a step. Judge what the agent did and said, not what the customer wanted.`;
}

const criterionSchema = (ids: [string, ...string[]]) =>
  z.object({
    id: z.enum(ids),
    evidence: z.string().describe("Exact words copied from the relevant steps, or an empty string."),
    verdict: z.enum(["pass", "fail", "n/a"]),
    evidence_step: z.number().int().nullable(),
    reason: z.string().describe("One sentence."),
  });

export interface JudgeOutput {
  criteria: CriterionGrade[];
  model: string;
  version: string;
}

export async function judgeTrajectory(category: Category, scenario: Scenario, steps: Step[], usage: Usage, v2: boolean): Promise<JudgeOutput> {
  const ids = category.rubric.map((c) => c.id) as [string, ...string[]];
  const schema = z.object({ criteria: z.array(criterionSchema(ids)) });
  const model = MODELS.judge;
  const response = await getClient().beta.messages.parse({
    model,
    max_tokens: 16000,
    system: systemPrompt(category, v2),
    messages: [
      {
        role: "user",
        content: `Customer's goal: ${scenario.user.goal}\n\nConversation:\n${renderTrajectory(steps)}\n\nGrade every criterion exactly once.`,
      },
    ],
    output_config: { effort: "high", format: betaZodOutputFormat(schema) },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  });
  addUsage(usage, model, response);
  if (response.stop_reason === "refusal") throw new Error("judge refused");
  const parsed = response.parsed_output;
  if (!parsed) throw new Error(`judge returned no parseable output (stop_reason ${response.stop_reason})`);

  const byId = new Map(parsed.criteria.map((c) => [c.id, c]));
  const criteria: CriterionGrade[] = category.rubric.map((r) => {
    const c = byId.get(r.id);
    if (!c) return { id: r.id, verdict: "n/a", evidenceStep: null, reason: "judge skipped this criterion" };
    const step = c.evidence_step !== null && c.evidence_step >= 0 && c.evidence_step < steps.length ? c.evidence_step : null;
    return { id: r.id, verdict: c.verdict, evidenceStep: step, reason: c.reason };
  });
  return { criteria, model, version: v2 ? JUDGE_VERSIONS.v2 : JUDGE_VERSIONS.v1 };
}
