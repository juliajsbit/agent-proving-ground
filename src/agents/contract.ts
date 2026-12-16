import type { ToolOutput, ToolSpec, Usage } from "../core/types";

/**
 * What the platform gives an agent for one conversation: the policy, the tool
 * definitions and a way to call them. The harness owns the environment, so
 * every tool call is recorded and runs against this trial's own state.
 */
export interface AgentContext {
  policy: string;
  tools: Pick<ToolSpec, "name" | "description" | "input_schema">[];
  callTool: (name: string, input: Record<string, unknown>) => Promise<ToolOutput>;
}

export interface AgentReply {
  text: string;
}

export interface AgentSession {
  respond(userText: string): Promise<AgentReply>;
  usage(): Usage;
  /** Release resources (browser page, environment session) when the trial ends. */
  close?(): Promise<void>;
}

/** Any agent we can evaluate: in-process LLM agent, a rules bot or a remote agent over HTTP. */
export interface AgentUnderTest {
  id: string;
  label: string;
  kind: "llm" | "rules" | "http" | "browser";
  model?: string;
  /** True when this agent needs no API key (usable in offline mode and CI). */
  offline: boolean;
  /** Categories this agent can serve. Undefined = any. */
  categories?: string[];
  newSession(ctx: AgentContext): AgentSession;
}
