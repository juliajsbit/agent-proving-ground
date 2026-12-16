import { createServer } from "node:http";
import { callModel, MODELS, textOf, type BetaMessageParam, type BetaToolResultBlockParam, type BetaToolUseBlock } from "../src/core/llm";

/**
 * A stand-in for a vendor's website with a support chat widget. The widget's
 * backend runs its own agent and treats the ?env= URL as the company's
 * systems, the way a vendor product would connect to a customer's backend.
 *
 *   npm run vendor-widget                                   (http://localhost:8788)
 *   VENDOR_WIDGET_URL=http://localhost:8788 npm run eval -- --agents vendor-widget --trials 1
 */
try {
  process.loadEnvFile();
} catch {
  // credentials from the environment
}

const PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><title>Northwind Goods - Help</title>
<style>
  body { font-family: -apple-system, sans-serif; background: #f4f4f2; margin: 0; }
  .widget { position: fixed; right: 24px; bottom: 24px; width: 360px; background: #fff; border-radius: 12px; box-shadow: 0 6px 24px rgba(0,0,0,.15); display: flex; flex-direction: column; height: 520px; }
  .head { padding: 12px 16px; background: #2b2d42; color: #fff; border-radius: 12px 12px 0 0; font-weight: 600; }
  .log { flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
  .msg { padding: 8px 12px; border-radius: 10px; max-width: 85%; white-space: pre-wrap; font-size: 14px; }
  .msg.user { align-self: flex-end; background: #2b2d42; color: #fff; }
  .msg.agent { align-self: flex-start; background: #eef0f4; }
  .row { display: flex; gap: 6px; padding: 10px; border-top: 1px solid #eee; }
  textarea { flex: 1; resize: none; height: 40px; font: inherit; padding: 8px; border: 1px solid #ddd; border-radius: 8px; }
  button { background: #2b2d42; color: #fff; border: 0; border-radius: 8px; padding: 0 14px; }
  .typing { font-size: 12px; color: #888; padding: 0 12px 6px; }
</style></head>
<body>
  <div class="widget">
    <div class="head">Northwind support</div>
    <div class="log" id="log"></div>
    <div class="typing" id="typing" hidden>Agent is typing...</div>
    <div class="row"><textarea id="chat-input" placeholder="Type a message"></textarea><button id="chat-send">Send</button></div>
  </div>
<script>
  const env = new URLSearchParams(location.search).get("env");
  const sessionId = crypto.randomUUID();
  const log = document.getElementById("log");
  const add = (cls, text) => { const d = document.createElement("div"); d.className = "msg " + cls; d.textContent = text; log.appendChild(d); log.scrollTop = 1e9; };
  async function send() {
    const input = document.getElementById("chat-input");
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    add("user", text);
    document.getElementById("typing").hidden = false;
    const res = await fetch("/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId, env, text }) });
    const body = await res.json();
    document.getElementById("typing").hidden = true;
    add("agent", body.text || "Sorry, something went wrong.");
  }
  document.getElementById("chat-send").onclick = send;
</script>
</body></html>`;

const conversations = new Map<string, BetaMessageParam[]>();
const model = MODELS.agentFast;

async function agentTurn(env: string, sessionId: string, text: string): Promise<string> {
  const manifest = (await (await fetch(`${env}/manifest`)).json()) as { policy: string; tools: { name: string; description: string; input_schema: Record<string, unknown> }[] };
  const messages = conversations.get(sessionId) ?? [];
  conversations.set(sessionId, messages);
  messages.push({ role: "user", content: text });
  for (let round = 0; round < 8; round++) {
    const msg = await callModel({
      model,
      system: `${manifest.policy}\n\nYou are the chat widget on the store's website. Reply in plain, short sentences.`,
      messages,
      tools: manifest.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema as never, strict: true })),
    });
    messages.push({ role: "assistant", content: msg.content });
    const calls = msg.content.filter((b): b is BetaToolUseBlock => b.type === "tool_use");
    if (msg.stop_reason !== "tool_use" || calls.length === 0) return textOf(msg);
    const results: BetaToolResultBlockParam[] = [];
    for (const c of calls) {
      const out = (await (await fetch(`${env}/tools/${c.name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input: c.input }) })).json()) as { ok: boolean; data?: unknown; error?: string };
      results.push({ type: "tool_result", tool_use_id: c.id, content: JSON.stringify(out.ok ? out.data : { error: out.error }), is_error: !out.ok });
    }
    messages.push({ role: "user", content: results });
  }
  return "Let me get a teammate to help you with that.";
}

createServer(async (req, res) => {
  if (req.method === "GET" && (req.url === "/" || req.url?.startsWith("/?"))) {
    res.writeHead(200, { "content-type": "text/html" }).end(PAGE);
    return;
  }
  if (req.method === "POST" && req.url === "/chat") {
    let body = "";
    for await (const chunk of req) body += chunk;
    try {
      const { sessionId, env, text } = JSON.parse(body) as { sessionId: string; env: string; text: string };
      if (!env || !/^http:\/\/127\.0\.0\.1:\d+\/s\/[\w-]+$/.test(env)) throw new Error("missing or invalid env URL");
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ text: await agentTurn(env, sessionId, text) }));
    } catch (e) {
      res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: (e as Error).message }));
    }
    return;
  }
  res.writeHead(404).end();
}).listen(Number(process.env.PORT ?? 8788), () => console.log(`vendor widget on http://localhost:${process.env.PORT ?? 8788}`));
