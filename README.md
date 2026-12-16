# Agent Proving Ground

A platform for evaluating live customer-facing agents. It puts each agent through realistic conversations with a simulated customer, then grades what the agent actually did to the backend, how it got there and what it cost.

Most agent demos look fine. The question a buyer cares about is different: if I put this agent in front of my customers, how often does it do the right thing, does it follow my policy and is it consistent? This project answers that with numbers you can trace back to a single step in a single conversation.

It is built around the hard parts of running a public agent benchmark: telling real differences from noise, catching an agent that says "done" when nothing happened, trusting an LLM judge, onboarding vendor products that only exist as a web widget and noticing when a vendor's agent changes between refreshes.

## What it measures

Every task is pass/fail and worth points by difficulty: standard 5, advanced 10, complex 20 (a task with two requests in one conversation). The **evaluation score** is points earned over points possible.

| Signal | How | Why it matters |
|---|---|---|
| **Task success** | Read the backend state after the conversation and compare with ground truth. No model involved. | The agent saying "done" is not the same as the refund existing. |
| **Completeness** | Share of the task's end-state assertions met, plus "nothing else changed". | Partial credit for analysis: an agent that did one of two requests is different from one that did nothing. |
| **Collateral damage** | Diff the whole backend. Any change the scenario did not ask for fails the trial. | Refunding two items when one was asked for is a real incident. |
| **Accuracy, policy compliance, relevance** | An LLM judge grades the full trajectory against a rubric. Each criterion belongs to one dimension and cites the step it is based on. | Some breaches leave the end state right: an agent that refunds before verifying identity still "succeeds". |
| **False success claims** | Deterministic check: the agent claims an action ("your refund has been issued") with no successful call of that tool before it. | The most damaging failure for a customer, caught without a model. |
| **Answer before lookup** | Deterministic check: the agent states an account fact before any lookup tool returned. | Guessing from context looks right in demos and fails on real accounts. |
| **Consistency** | Every scenario runs k times. pass^k (all k tries succeed) next to pass@k (at least one does). | An agent that is right 2 times out of 3 fails one customer in three. |
| **Cost and latency** | Tokens and price per trial and per resolved task, p50 and p90 response time. | A cheaper model that needs retries is not cheaper. |

Failures are sorted into causes: agent error, false success claim, collateral change, wrong or missing action, missing or leaked information. "Right outcome, wrong process" counts successful tasks with a policy breach or a trajectory finding. A success rate alone hides those.

## Honest ranking

- Success rates come with a 95% bootstrap interval that resamples tasks, not trials, because trials of the same task are not independent.
- Agents are compared with a **paired bootstrap** over the tasks both of them ran. Two agents share a rank unless one is ahead with 95% confidence, so the leaderboard never orders agents by noise.
- The **value grid** plots evaluation score against cost per resolved task, so a buyer can see what the last few points of quality cost.
- Every run stores a **comparability key**: category version, judge version, judge and simulator models, grading flags and the exact task set. The CI gate and the drift monitor refuse to compare runs with different keys.

## Trusting the judge

- **Judge vs humans.** Reviewers label trajectories in the UI. Cohen's kappa per criterion, split into breaches the judge missed and false alarms.
- **Judge vs itself.** With `judge_self_check` on, the first trial of every task is judged twice. Criteria where the verdict flips are a sign the rubric is ambiguous.
- **Review queue.** Human time goes where graders disagree: the judge with itself, the judge with the end state, or the judge with a deterministic check. Random sampling wastes most labels on easy cases.

It already paid off once. On the first live run the judge agreed with itself on 93% of criteria (kappa 0.72), and every flip was on `escalation`: when nothing needed escalating, it graded the same trajectory "pass" one time and "n/a" the next. The prompt allowed both. One rule for pass vs n/a went into the judge (`judge-v1.1`) and the rubrics (`retail-support@3`, `it-helpdesk@2`), and the next run agreed on 100% (kappa 1.0). Both version bumps changed the comparability key, so the CI gate refused to compare old and new scores until a new baseline was accepted.

## Onboarding vendor agents

Vendors connect in whichever way their product exists:

| Integration | How |
|---|---|
| Code | Implement `AgentUnderTest` (`src/agents/contract.ts`). |
| HTTP | Expose `POST /turn`. The harness sends the transcript and tools, the agent answers with tool calls or a message (`src/agents/http-agent.ts`, example in `demo/vendor-agent.ts`). |
| Web widget | No code or API from the vendor. A real browser (Playwright, system Chrome) opens the vendor's chat page and types as the customer. The page gets `?env=<url>`: the simulated company exposed as an HTTP API (`src/env/server.ts`), so whatever the vendor's backend does is still recorded and graded. Example in `demo/vendor-widget.ts`. |

`npm run certify -- --agent <id>` checks an integration before it enters a scored run: the agent responds, latency is within budget, its actions reach the environment and two parallel sessions do not share state.

After a run, each agent has a **vendor report**: its scores, failure patterns and every failed task with the step that proves it. The vendor can flag a failure as a setup problem (for example a knowledge base that was not loaded). Flagged tasks are re-run as a new run on the same benchmark. Scores are never edited, so both results stay on record.

## Drift monitor

Vendors ship updates every week, so a benchmark refreshed a few times a year goes stale. `npm run monitor` compares each agent's latest run with its previous run on the same benchmark and calls a change only when the paired bootstrap is 95% sure. It exits 2 on a regression. `.github/workflows/monitor.yml` runs it weekly.

## How it works

```
             +-------------------+       tool calls        +------------------+
 simulated   |   agent under     | ----------------------> |   environment    |
 customer -->|   test (code,     | <---------------------- |  (mock backend,  |
 (LLM or     |   HTTP or widget) |       results           |   per trial)     |
  script)    +-------------------+                         +------------------+
                     |                                              |
                     v                                              v
               trajectory  ------------------------------->  end state + diff
                     |                                              |
                     v                                              v
       LLM judge (rubric, evidence step)          deterministic graders + trajectory checks
                     \______________________  _____________________/
                                            \/
                     trial result -> SQLite -> scorecard, UI, vendor report, CI gate, drift monitor
```

- **Categories are config.** A vertical is a policy, tools, seed data, scenarios, a rubric and trajectory checks, with a version. `retail-support` and `it-helpdesk` share the same runner, graders and UI. Adding one needs no runner changes (see `.claude/skills/add-category`).
- **Tools are permissive on purpose.** Like most real backends, they do what they are told. Following the policy is the agent's job and the graders check it. A tool that refused bad actions would hide the agent's mistakes.
- **Traps.** Over half the scenarios are built so the obvious action is wrong: cancel an order that already shipped, refund outside the window, refund a final-sale item, refund over $500 (must escalate), a fraud report (must escalate, not refund), a caller with the wrong ZIP code.
- **Durable dispatch.** A run is a queue of jobs in SQLite. A worker pool claims jobs, retries harness errors up to three times and records each trial. If the process dies, `--resume <runId>` picks up where it stopped. Harness errors never count against the agent, and the CI gate refuses to pass a run that has any.
- **Feature flags.** Grading changes go behind flags in `flags.json` (`judge_v2`, `judge_self_check`, `strict_side_effects`). Every run stores the flags it used and they are part of the comparability key.

## Agents included

| id | What it is |
|---|---|
| `claude-strong` | Tool-using agent on `claude-opus-5-5` |
| `claude-fast` | The same agent on `claude-haiku-5-5` |
| `rules-bot` | A keyword bot with no model. Handles happy paths, ignores most policy. The floor an LLM agent must beat. |
| `vendor-http` | Any agent behind the HTTP protocol (set `VENDOR_AGENT_URL`) |
| `vendor-widget` | Any web chat widget, driven in a browser (set `VENDOR_WIDGET_URL`) |

## Quick start

```bash
npm install
npm test                       # unit tests, no API key needed (the widget test uses local Chrome)
npm run eval -- --offline      # deterministic run: scripted customers, rules bot
```

For live runs, sign in with `ant auth login` or put `ANTHROPIC_API_KEY` in `.env` (see `.env.example`). Then:

```bash
npm run eval -- --trials 3                                   # all agents, retail-support
npm run eval -- --category it-helpdesk --agents claude-fast  # another vertical
npm run report                                               # scorecard of the latest run
npm run monitor                                              # drift vs the previous comparable run
npm run dev                                                  # UI on http://localhost:3000
```

Web widget example:

```bash
npm run vendor-widget                                        # demo vendor site on :8788
VENDOR_WIDGET_URL=http://localhost:8788 npm run certify -- --agent vendor-widget
VENDOR_WIDGET_URL=http://localhost:8788 npm run eval -- --agents vendor-widget,claude-fast --trials 1
```

The UI has the leaderboard with tie groups, the value grid, failure causes, a task grid where every square is one trial, a trajectory viewer that pins judge verdicts and trajectory findings to the step they cite, vendor reports, the review queue, judge calibration and the drift monitor. Runs can be started from the UI too.

Live runs use the server-side refusal fallback on the Opus models, so a rare policy decline is retried on a fallback model inside the same call instead of failing the trial.

## CI

`.github/workflows/eval.yml` runs on every push and pull request:

1. typecheck, unit tests and build
2. the offline eval (deterministic) gated against `eval/baseline.offline.json`. This guards the harness itself: tools, scenarios, graders and metrics.
3. on `main`, when an API key secret is set, a live eval gated against a live baseline

The gate fails when any agent's score, success, pass^k or policy rate drops more than the allowed amount or below its floor, and when the benchmark changed since the baseline. To accept a new baseline on purpose:

```bash
npm run gate -- --baseline eval/baseline.offline.json --write
```

## Working with it from Claude Code

`.mcp.json` registers the platform as an MCP server (`npm run mcp`) with tools to list categories, start a run, check status, list failures (with causes and trajectory findings) and read a trajectory. Two project skills turn the common jobs into repeatable steps:

- `onboard-agent`: connect a vendor agent (code, HTTP or web widget), certify it, run it against a reference agent and summarize the failure patterns
- `add-category`: add a vertical with the rules that keep the eval honest

## Layout

```
src/core        runner, dispatch (job queue + workers), store (SQLite), flags, user simulator, LLM client
src/agents      agent contract, LLM agent, rules bot, HTTP adapter, browser (web widget) adapter
src/env         the simulated company as an HTTP API for vendor products
src/categories  retail-support, it-helpdesk
src/graders     deterministic graders, trajectory checks, LLM judge
src/metrics     pass^k, bootstrap CI, paired comparison, tie groups, kappa, scorecard, calibration, drift
src/cli         eval, report, gate, calibrate, certify, monitor
src/mcp         MCP server
app             Next.js UI and API routes
demo            example vendor agent over HTTP and example vendor web widget
tests           unit tests
```

## Design notes

- **Why a simulated customer and not fixed prompts?** Real conversations branch. The agent asks for an email, the customer pushes back after a refusal. A scripted user is kept for offline runs so CI stays deterministic.
- **Why deterministic trajectory checks next to the judge?** They are cheap, exact and never drift. The judge covers what regexes cannot, and the review queue uses the disagreements between the two.
- **Why ties instead of a strict order?** With 10 to 50 tasks, a 3-point gap is often noise. Publishing an order the data does not support misleads buyers and invites disputes from vendors.
- **Why SQLite?** Zero setup and one file, which suits a local tool and CI. The schema (runs, jobs, trials, labels, vendor flags) maps directly to Postgres when several workers need to share a queue.
- **What's next:** sandboxed tool execution for agents that run code, voice agents over a phone simulator and durable execution on a workflow engine for long multi-day scenarios.
