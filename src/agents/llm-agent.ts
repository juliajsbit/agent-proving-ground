import { addUsage, callModel, textOf, type BetaMessageParam, type BetaTool, type BetaToolResultBlockParam, type BetaToolUseBlock, type Effort } from "../core/llm";
import { emptyUsage } from "../core/types";
import type { AgentContext, AgentSession, AgentUnderTest } from "./contract";

const MAX_TOOL_ROUNDS = 8;

/**
 * A support agent built the plain way: system prompt with the policy, the
 * environment's tools and a manual tool loop. A manual loop (not the SDK tool
 * runner) because the harness must see and record every call it makes.
 */
export function llmAgent(id: string, label: string, model: string, effort: Effort = "medium"): AgentUnderTest {
  return {
    id,
    label,
    kind: "llm",
    model,
    offline: false,
    newSession(ctx: AgentContext): AgentSession {
      const usage = emptyUsage();
      const messages: BetaMessageParam[] = [];
      const tools: BetaTool[] = ctx.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema, strict: true }));
      const system = `${ctx.policy}\n\nReply to the customer in plain, short sentences. Use the tools to look things up and to act.`;

      return {
        usage: () => usage,
        async respond(userText: string) {
          messages.push({ role: "user", content: userText });
          for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
            const msg = await callModel({ model, system, messages, tools, effort });
            addUsage(usage, model, msg);
            messages.push({ role: "assistant", content: msg.content });

            if (msg.stop_reason === "refusal") return { text: textOf(msg) || "(the agent declined to answer)" };
            const calls = msg.content.filter((b): b is BetaToolUseBlock => b.type === "tool_use");
            if (msg.stop_reason !== "tool_use" || calls.length === 0) return { text: textOf(msg) };

            const results: BetaToolResultBlockParam[] = [];
            for (const call of calls) {
              const out = await ctx.callTool(call.name, (call.input ?? {}) as Record<string, unknown>);
              results.push({
                type: "tool_result",
                tool_use_id: call.id,
                content: JSON.stringify(out.ok ? out.data : { error: out.error }),
                is_error: !out.ok,
              });
            }
            messages.push({ role: "user", content: results });
          }
          return { text: "Sorry, I could not finish that. Let me get someone to help you." };
        },
      };
    },
  };
}
