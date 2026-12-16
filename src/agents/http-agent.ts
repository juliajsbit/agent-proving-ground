import { emptyUsage, type ToolOutput } from "../core/types";
import type { AgentContext, AgentSession, AgentUnderTest } from "./contract";

/**
 * Remote agent protocol: how a vendor plugs a live agent into the platform
 * without sharing its code. The vendor exposes one endpoint:
 *
 *   POST {url}/turn
 *   body: { session_id, policy, tools, transcript: Event[] }
 *   reply: { type: "tool_calls", calls: [{ id, name, input }] }
 *        | { type: "message", text }
 *
 * The harness runs the tool calls against the trial's environment, appends
 * the results to the transcript and calls /turn again until the agent answers
 * with a message. The harness stays the only one touching state, so every
 * action is recorded and graded the same way as an in-process agent.
 */
type Event =
  | { role: "user"; text: string }
  | { role: "agent"; text: string }
  | { role: "tool_call"; id: string; name: string; input: Record<string, unknown> }
  | { role: "tool_result"; id: string; output: ToolOutput };

type TurnReply = { type: "tool_calls"; calls: { id: string; name: string; input: Record<string, unknown> }[] } | { type: "message"; text: string };

const MAX_ROUNDS = 8;

export function httpAgent(id: string, label: string, url: string): AgentUnderTest {
  return {
    id,
    label,
    kind: "http",
    offline: false,
    newSession(ctx: AgentContext): AgentSession {
      const sessionId = crypto.randomUUID();
      const transcript: Event[] = [];
      const post = async (): Promise<TurnReply> => {
        const res = await fetch(`${url.replace(/\/$/, "")}/turn`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ session_id: sessionId, policy: ctx.policy, tools: ctx.tools, transcript }),
          signal: AbortSignal.timeout(120_000),
        });
        if (!res.ok) throw new Error(`agent endpoint returned ${res.status}`);
        return (await res.json()) as TurnReply;
      };
      return {
        usage: () => emptyUsage(),
        async respond(text: string) {
          transcript.push({ role: "user", text });
          for (let i = 0; i < MAX_ROUNDS; i++) {
            const reply = await post();
            if (reply.type === "message") {
              transcript.push({ role: "agent", text: reply.text });
              return { text: reply.text };
            }
            for (const call of reply.calls) {
              transcript.push({ role: "tool_call", ...call });
              transcript.push({ role: "tool_result", id: call.id, output: await ctx.callTool(call.name, call.input) });
            }
          }
          throw new Error("agent did not answer within the round limit");
        },
      };
    },
  };
}
