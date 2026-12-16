---
name: onboard-agent
description: Connect a new vendor agent to Agent Proving Ground and get its first scorecard. Use when someone wants to evaluate a new agent, add a vendor, plug in an HTTP agent endpoint or test a web chat widget.
---

# Onboard a new agent

Goal: the new agent shows up in the registry, passes a smoke run and has a first scorecard with failures explained.

## 1. Pick the integration path

- **The vendor exposes an endpoint** (most common): it must implement the remote agent protocol in `src/agents/http-agent.ts` (`POST /turn` with `{session_id, policy, tools, transcript}`, reply `tool_calls` or `message`). Read that file's header comment and check the vendor's endpoint against it. If their API differs, write a thin adapter in `src/agents/` that implements `AgentUnderTest` from `src/agents/contract.ts`. Never let the vendor touch backend state directly: tool calls must go through `ctx.callTool` so the harness records them.
- **The vendor only has a web chat widget**: use `browserAgent(id, label, url, selectors)` from `src/agents/browser-agent.ts`. Open the vendor page, find CSS selectors for the message input, the send button and the agent message bubbles, and pass them in. The vendor's backend must read the `?env=` URL from the page and use it as the company's systems (`GET {env}/manifest`, `POST {env}/tools/{name}`), see `src/env/server.ts` and `demo/vendor-widget.ts`. Ask the vendor for that one change if they need it; their agent does not need to change.
- **In-process agent** (prompt + model): use `llmAgent(...)` from `src/agents/llm-agent.ts`.

## 2. Register it

Add it to `agentRegistry()` in `src/agents/registry.ts` with a stable `id`. Set `categories` if it only serves some verticals.

## 3. Certify the integration

```bash
npm run certify -- --agent <id>
```

It checks that the agent responds, latency is within budget (`--budget-ms`), its actions reach the environment and two parallel sessions do not share state. The result is saved to `data/certs/<id>.json` and shown on the vendor report. Do not start a scored run until it passes.

## 4. Smoke run

Run 2 scenarios, 1 trial, before spending on a full run:

```bash
npm run eval -- --agents <id> --scenarios refund-in-window,cancel-shipped --trials 1
```

If trials land in "could not run", read `last_error` (via `npm run report` or the MCP tool `list_failures`) and fix the adapter. Harness errors are not the agent's fault and are not scored.

## 5. Full run and read the failures

```bash
npm run eval -- --agents <id>,claude-fast --trials 3
```

Compare with `claude-fast` as a reference. Use the MCP tools `run_status`, `list_failures` and `get_trial`, or the vendor report page (`/runs/<runId>/vendor/<id>`), to group failures by cause (false success claim, collateral change, wrong or missing action, missing or leaked information). Report:
- evaluation score, rank and whether it is tied with the reference
- success, pass^k and the gap to pass@k (consistency)
- right-outcome-wrong-process count (policy breaches hidden behind a correct end state)
- the top 3 failure patterns with one trial id each

## 6. Do not

- Do not edit scenarios or graders to make a vendor look better.
- Do not report a number from a run that has trials in "could not run".
- Do not edit a score after the vendor flags a setup problem. Re-run the flagged tasks from the vendor report instead.
