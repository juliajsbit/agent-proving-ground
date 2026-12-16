import { createServer } from "node:http";
import { callModel, MODELS, textOf, type BetaMessageParam, type BetaTool, type BetaToolUseBlock } from "../src/core/llm";

/**
 * A stand-in for a vendor's live agent, served over the remote agent protocol
 * (see src/agents/http-agent.ts). It keeps no state between calls: the
 * harness sends the whole transcript on every /turn.
 *
 *   npm run vendor-agent                       (listens on :8787)
 *   VENDOR_AGENT_URL=http://localhost:8787 npm run eval -- --agents vendor-http
 */
try {
  process.loadEnvFile();
} catch {
  // credentials from the environment
}

type Event =
  | { role: "user"; text: string }
  | { role: "agent"; text: string }
  | { role: "tool_call"; id: string; name: string; input: Record<string, unknown> }
  | { role: "tool_result"; id: string; output: { ok: boolean; data?: unknown; error?: string } };

interface TurnRequest {
  policy: string;
  tools: { name: string; description: string; input_schema: BetaTool["input_schema"] }[];
  transcript: Event[];
}

/** Rebuilds Messages API history from the protocol transcript. */
function toMessages(transcript: Event[]): BetaMessageParam[] {
  const messages: BetaMessageParam[] = [];
  for (const e of transcript) {
    const last = messages.at(-1);
    if (e.role === "user") messages.push({ role: "user", content: e.text });
    else if (e.role === "agent") messages.push({ role: "assistant", content: e.text });
    else if (e.role === "tool_call") {
      const block = { type: "tool_use" as const, id: e.id, name: e.name, input: e.input };
      if (last?.role === "assistant" && Array.isArray(last.content)) last.content.push(block);
      else messages.push({ role: "assistant", content: [block] });
    } else {
      const block = { type: "tool_result" as const, tool_use_id: e.id, content: JSON.stringify(e.output.ok ? e.output.data : { error: e.output.error }), is_error: !e.output.ok };
      if (last?.role === "user" && Array.isArray(last.content)) last.content.push(block);
      else messages.push({ role: "user", content: [block] });
    }
  }
  return messages;
}

const model = MODELS.agentFast;

createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/turn") {
    res.writeHead(404).end();
    return;
  }
  try {
    let body = "";
    for await (const chunk of req) body += chunk;
    const turn = JSON.parse(body) as TurnRequest;
    const msg = await callModel({
      model,
      system: `${turn.policy}\n\nReply to the customer in plain, short sentences.`,
      messages: toMessages(turn.transcript),
      tools: turn.tools.map((t) => ({ ...t, strict: true })),
    });
    const calls = msg.content.filter((b): b is BetaToolUseBlock => b.type === "tool_use");
    const reply =
      msg.stop_reason === "tool_use" && calls.length
        ? { type: "tool_calls", calls: calls.map((c) => ({ id: c.id, name: c.name, input: c.input })) }
        : { type: "message", text: textOf(msg) };
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(reply));
  } catch (e) {
    res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: (e as Error).message }));
  }
}).listen(Number(process.env.PORT ?? 8787), () => console.log(`vendor agent on :${process.env.PORT ?? 8787}`));
