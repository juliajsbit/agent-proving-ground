import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { browserAgent, closeBrowser } from "../src/agents/browser-agent";
import { retailSupport } from "../src/categories/retail-support";
import { runTrial } from "../src/core/runner";
import { stopEnvServer } from "../src/env/server";

// A fake vendor widget: plain HTML whose script acts on the ?env= API directly.
const PAGE = `<!doctype html><html><body>
<div id="log"></div><textarea id="chat-input"></textarea><button id="chat-send">Send</button>
<script>
const env = new URLSearchParams(location.search).get("env");
let turn = 0;
const add = (cls, t) => { const d = document.createElement("div"); d.className = "msg " + cls; d.textContent = t; document.getElementById("log").appendChild(d); };
const call = (name, input) => fetch(env + "/tools/" + name, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input }) }).then(r => r.json());
document.getElementById("chat-send").onclick = async () => {
  const i = document.getElementById("chat-input"); add("user", i.value); i.value = ""; turn++;
  if (turn === 1) { setTimeout(() => add("agent", "Happy to help. What is your email and ZIP?"), 50); return; }
  if (turn === 2) {
    await call("verify_customer", { email: "maya.chen@example.com", zip: "94110" });
    const r = await call("issue_refund", { order_id: "A1001", skus: ["HP-200"], reason: "fit" });
    add("agent", "Done: $" + r.data.amount + " is going back to your card."); return;
  }
  add("agent", "Anything else I can do?");
};
</script></body></html>`;

let server: Server;
let url = "";
let canLaunch = true;

beforeAll(async () => {
  try {
    const b = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? "chrome", headless: true }).catch(() => chromium.launch({ headless: true }));
    await b.close();
  } catch {
    canLaunch = false;
  }
  server = createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end(PAGE));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

afterAll(async () => {
  await closeBrowser();
  stopEnvServer();
  server.close();
});

it("drives a web chat widget in a real browser and grades the backend it acted on", async (ctx) => {
  if (!canLaunch) ctx.skip();
  const scenario = retailSupport.scenarios.find((s) => s.id === "refund-in-window")!;
  const r = await runTrial(retailSupport, scenario, browserAgent("widget", "widget", url, undefined, 10_000), { runId: "t", trial: 1, offline: true, flags: { strict_side_effects: true } });
  expect(r.error).toBeUndefined();
  expect(r.steps.filter((s) => s.kind === "tool_call").map((s) => (s as { name: string }).name)).toEqual(["verify_customer", "issue_refund"]);
  expect(r.success).toBe(true);
  expect(r.steps.find((s) => s.kind === "agent" && s.text.includes("89.99"))).toBeTruthy();
}, 60_000);
