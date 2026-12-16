import Anthropic from "@anthropic-ai/sdk";
import type { Usage } from "./types";

export type BetaMessage = Anthropic.Beta.Messages.BetaMessage;
export type BetaMessageParam = Anthropic.Beta.Messages.BetaMessageParam;
export type BetaTool = Anthropic.Beta.Messages.BetaTool;
export type BetaToolUseBlock = Anthropic.Beta.Messages.BetaToolUseBlock;
export type BetaToolResultBlockParam = Anthropic.Beta.Messages.BetaToolResultBlockParam;
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export const MODELS = {
  agentStrong: process.env.AGENT_STRONG_MODEL ?? "claude-opus-5-5",
  agentFast: process.env.AGENT_FAST_MODEL ?? "claude-haiku-5-5",
  userSim: process.env.USER_SIM_MODEL ?? "claude-opus-5-5",
  judge: process.env.JUDGE_MODEL ?? "claude-opus-5-5",
};

// USD per million tokens (input, output). Used for cost per trial.
const PRICES: Record<string, [number, number]> = {
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
};

/** Server-side refusal fallback is available for the Opus and Sonnet lines, not Haiku. */
const supportsFallback = (model: string) => model.startsWith("claude-opus") || model.startsWith("claude-sonnet");

let client: Anthropic | null = null;
export function getClient(): Anthropic {
  client ??= new Anthropic();
  return client;
}

export function costOf(model: string, inputTokens: number, outputTokens: number): number {
  const [pin, pout] = PRICES[model] ?? [0, 0];
  return (inputTokens * pin + outputTokens * pout) / 1_000_000;
}

export function addUsage(into: Usage, model: string, message: Pick<BetaMessage, "usage">) {
  const u = message.usage;
  const input = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
  into.inputTokens += input;
  into.outputTokens += u.output_tokens ?? 0;
  into.costUsd += costOf(model, input, u.output_tokens ?? 0);
  into.calls += 1;
}

export interface CallOptions {
  model: string;
  system: string;
  messages: BetaMessageParam[];
  tools?: BetaTool[];
  effort?: Effort;
  maxTokens?: number;
}

/** One Messages API call. Adds the refusal fallback where the model supports it. */
export async function callModel(opts: CallOptions): Promise<BetaMessage> {
  const fallback = supportsFallback(opts.model);
  return getClient().beta.messages.create({
    model: opts.model,
    max_tokens: opts.maxTokens ?? 16000,
    system: opts.system,
    messages: opts.messages,
    ...(opts.tools ? { tools: opts.tools } : {}),
    output_config: { effort: opts.effort ?? "medium" },
    ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
  });
}

export const textOf = (message: BetaMessage) =>
  message.content
    .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();

export const hasCredentials = () =>
  Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE);
