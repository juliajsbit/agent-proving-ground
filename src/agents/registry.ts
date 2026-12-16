import { MODELS } from "../core/llm";
import type { AgentUnderTest } from "./contract";
import { browserAgent } from "./browser-agent";
import { httpAgent } from "./http-agent";
import { llmAgent } from "./llm-agent";
import { rulesBot } from "./rules-bot";

export function agentRegistry(): AgentUnderTest[] {
  const agents: AgentUnderTest[] = [
    llmAgent("claude-strong", `Claude agent (${MODELS.agentStrong})`, MODELS.agentStrong, "medium"),
    llmAgent("claude-fast", `Claude agent (${MODELS.agentFast})`, MODELS.agentFast, "medium"),
    rulesBot,
  ];
  // A vendor's live agent behind the remote agent protocol (see demo/vendor-agent.ts).
  if (process.env.VENDOR_AGENT_URL) agents.push(httpAgent("vendor-http", "Vendor agent (HTTP)", process.env.VENDOR_AGENT_URL));
  // A vendor's web chat widget, driven in a real browser (see demo/vendor-widget.ts).
  if (process.env.VENDOR_WIDGET_URL) agents.push(browserAgent("vendor-widget", "Vendor web widget (browser)", process.env.VENDOR_WIDGET_URL));
  return agents;
}

export function getAgent(id: string): AgentUnderTest {
  const a = agentRegistry().find((x) => x.id === id);
  if (!a) throw new Error(`Unknown agent "${id}". Known: ${agentRegistry().map((x) => x.id).join(", ")}`);
  return a;
}
