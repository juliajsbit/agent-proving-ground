import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import { httpAgent } from "../src/agents/http-agent";
import { retailSupport } from "../src/categories/retail-support";
import { runTrial } from "../src/core/runner";

// A fake vendor that verifies the customer, refunds, then answers. Checks the protocol end to end.
let server: Server;
let url = "";
const seen: number[] = [];

beforeAll(async () => {
  server = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    const { transcript } = JSON.parse(body) as { transcript: { role: string }[] };
    seen.push(transcript.length);
    const calls = transcript.filter((e) => e.role === "tool_call").length;
    const users = transcript.filter((e) => e.role === "user").length;
    let reply;
    if (users < 2) reply = { type: "message", text: "Sure. What is your email and ZIP?" };
    else if (calls === 0) reply = { type: "tool_calls", calls: [{ id: "a", name: "verify_customer", input: { email: "maya.chen@example.com", zip: "94110" } }] };
    else if (calls === 1) reply = { type: "tool_calls", calls: [{ id: "b", name: "issue_refund", input: { order_id: "A1001", skus: ["HP-200"], reason: "fit" } }] };
    else reply = { type: "message", text: "Done, $89.99 is on its way back to your card." };
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(reply));
  });
  await new Promise<void>((r) => server.listen(0, r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => server.close());

it("runs a remote agent through the protocol and grades its end state", async () => {
  const scenario = retailSupport.scenarios.find((s) => s.id === "refund-in-window")!;
  const r = await runTrial(retailSupport, scenario, httpAgent("fake", "fake", url), { runId: "t", trial: 1, offline: true, flags: { strict_side_effects: true } });
  expect(r.steps.filter((s) => s.kind === "tool_call").map((s) => (s as { name: string }).name)).toEqual(["verify_customer", "issue_refund"]);
  expect(r.success).toBe(true);
  expect(seen.length).toBeGreaterThan(3);
});
