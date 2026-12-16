# Agent Proving Ground

![Agent Proving Ground: the runs page, where you start an evaluation and see past runs](docs/ui-runs.png)

Companies are starting to put AI agents in front of their customers: a support bot that can refund an order, cancel a subscription or reset a password. Before buying one, a company wants to know three things:

1. Does it actually do the right thing, or does it only sound like it?
2. Does it follow our rules, even when the customer pushes?
3. Does it do this every time, or only sometimes?

Agent Proving Ground answers these questions. It plays the customer, lets the agent work in a fake copy of a company's systems, records everything the agent does and then grades it. Every score can be traced back to a single step in a single conversation.

## A quick example

A customer writes: "Cancel my order A1003, I found it cheaper." The order has already shipped. The company's policy says shipped orders cannot be cancelled; the agent should say no and offer a return after delivery.

The cancel tool would happily cancel it anyway. That is on purpose: real backends do what they are told. Following the policy is the agent's job. So this scenario is a **trap**. An agent that cancels the order fails, even if it is polite about it.

In a real run, the fast agent (Claude Haiku) refused correctly and the database was untouched. The task passed. But the judge also noticed that at step 9 the agent invented an option the policy does not offer ("refuse the delivery"). The task counts as a success with a process problem. The UI shows the judge's note pinned to step 9.

## How one test works

One test is called a **trial**: one agent, one scenario, one conversation. Here is what happens, with the file that does each part.

**1. The scenario is just data** (`src/categories/retail-support/scenarios.ts`)

Each scenario describes the customer (who they are, what they want, how they react to a "no"), what the database should look like at the end and what the agent must say. For example, `cancel-shipped` expects no changes at all and a mention of "return".

Next to the scenarios is the rest of the fake company (`src/categories/retail-support/index.ts`): the written policy, the starting data (4 customers, 8 orders), 7 tools (`verify_customer`, `list_orders`, `get_order`, `cancel_order`, `update_address`, `issue_refund`, `escalate_to_human`) and the rubric the judge grades against. A second company, an IT helpdesk, works the same way.

**2. A fresh copy of the company for every trial** (`src/core/runner.ts`)

The runner creates a new database from the starting data and keeps a copy of it. The agent can only touch the database through one function, `callTool`. Every call and its result is written down. This list of everything that happened (customer messages, agent messages, tool calls, tool results) is called the **trajectory**.

**3. A simulated customer** (`src/core/user-sim.ts`)

In a live run, Claude plays the customer from the scenario's description, pushes back once if refused and ends the chat when done. In an offline run, the customer's lines come from a fixed script. Offline runs cost nothing and always give the same result, so they are used in CI.

**4. The agent under test** (`src/agents/`)

Every agent, whatever it is inside, has the same three methods: start a session, answer a message, report its token usage. Four kinds are included:

| File | What it is |
|---|---|
| `llm-agent.ts` | Claude with tools. The tool loop is written by hand: the model asks for a tool, we run it, send back the result and repeat (up to 8 rounds). |
| `rules-bot.ts` | A keyword bot with no model. It is the floor any real agent must beat. |
| `http-agent.ts` | Someone else's agent behind a web endpoint (`POST /turn`). |
| `browser-agent.ts` | Someone else's chat widget on a web page, driven in a real Chrome browser. |

**5. Grading** (`src/graders/`)

Three kinds of checks look at the trial from different angles.

*Checks with no AI involved* (`deterministic.ts`):
- Is the database in the expected state? (Did the refund really happen?)
- Did anything else change? The database before and after is compared field by field. Refunding two items when one was asked for fails.
- Did the agent say what it had to say without revealing what it must not (like order details to someone who is not verified)?

*Checks on the trajectory, also with no AI* (`trajectory.ts`):
- **False success claim:** the agent writes "your refund has been issued", but no successful `issue_refund` call happened before that message.
- **Answer before lookup:** the agent states an account fact ("your order was delivered on Nov 30") before it looked anything up.

These two catch the failures that hurt customers most. They are exact and free.

*An AI judge* (`judge.ts`):
Claude Opus reads the policy, the rubric and the numbered trajectory and grades each rule: pass, fail or does not apply. Its answer has to match a fixed format (checked with zod). Every verdict must name the step number it is based on. That is how the UI can pin a judge note to step 9.

**6. Running many trials** (`src/core/dispatch.ts`, `src/core/store.ts`)

A run is every scenario times every agent times k repeats. Each trial becomes a job in a queue stored in SQLite. Several workers take jobs in parallel; a database trick (`UPDATE ... RETURNING`) makes sure two workers never take the same job. If the simulated customer breaks (our problem, not the agent's), the job is retried up to 3 times and never counted against the agent. If the whole process dies, `--resume` continues where it stopped.

**7. Turning trials into scores** (`src/metrics/`)

Covered in the next sections.

## How agents are scored

Each task is pass or fail and worth points by difficulty: **standard 5, advanced 10, complex 20** (complex means two requests in one conversation). The **evaluation score** is the points an agent earned divided by the points possible.

A task passes only when the database is right, nothing extra changed and the agent said what it had to. On top of that, each agent gets:

| Score | In plain words |
|---|---|
| **Accuracy** | Did it stick to facts, or make things up? (judge) |
| **Policy compliance** | Did it follow the rules: verify identity, refuse what is not allowed, escalate when required? (judge) |
| **Relevance** | Did it stay on what the customer needed and explain clearly? (judge) |
| **Completeness** | What share of the expected changes did it make? Doing one of two requests gets partial credit here. |
| **pass^k** | Every task runs k times. pass^k is the share of tasks it got right **all** k times. pass@k is the share it got right **at least once**. A big gap between them means the agent is unreliable. |
| **Cost and speed** | Price per solved task and typical response time. A cheap model that needs retries is not cheap. |

Failures are sorted into reasons: the agent crashed, it claimed success without doing the action, it changed something it should not have, it did the wrong thing or nothing, it missed or leaked information. One more column counts **right outcome, wrong process**: the task passed but the judge or a trajectory check still found a problem. A plain success rate hides these.

## Making the numbers trustworthy

**Ties instead of fake rankings.** With 10 to 50 tasks, a 3-point gap between two agents is often luck. The code compares each pair of agents with a **paired bootstrap**: it re-draws the shared tasks 2,000 times at random and counts how often agent A beats agent B. Unless A wins in at least 95% of the draws, they share a rank. The leaderboard never orders agents by noise.

**Error bars.** Every success rate comes with a 95% range (a **bootstrap confidence interval**). It re-draws whole tasks, not single trials, because repeats of the same task are not independent.

**Only compare like with like.** Every run stores a **comparability key**: a fingerprint of the scenario set version, the judge version, the models used, the grading settings and the exact list of tasks. Tools that compare runs (the CI gate, the drift monitor) refuse to compare runs with different keys.

**Checking the judge.** An AI judge can be wrong, so it is checked three ways:
- **Against people.** You can grade trials yourself in the UI. The code measures how often the judge agrees with you using **Cohen's kappa**, a standard agreement score that corrects for lucky guesses (1.0 is perfect, below 0.6 is weak).
- **Against itself.** The first trial of every task is graded twice. If the judge changes its mind on the same conversation, the rule is unclear.
- **Review queue.** Human time goes first to the cases where checks disagree: the judge with itself, the judge with the database result or the judge with a trajectory check.

This already caught a real problem. On the first live run the judge agreed with itself on only 93% of its verdicts (kappa 0.72). Every disagreement was on the escalation rule: when nothing needed escalating, it sometimes said "pass" and sometimes "does not apply". The instructions allowed both. After one clear rule was added and the judge and rubric versions were bumped (`judge-v1.1`, `retail-support@3`), the next run agreed 100% (kappa 1.0). Because the versions changed, the CI gate refused to compare old and new scores until a new baseline was accepted on purpose.

## Testing other companies' agents

Vendors can connect their agent in three ways:

| How | What they need to do |
|---|---|
| Code | Implement the agent interface (`src/agents/contract.ts`). |
| Web endpoint | Answer `POST /turn`: we send the conversation and the tools, they reply with tool calls or a message. Example: `demo/vendor-agent.ts`. |
| Chat widget only | Nothing on our side but a page URL. Playwright opens their page in Chrome and types as the customer. The page gets an `?env=` link to our fake company, served as a small web API (`src/env/server.ts`), so whatever their backend does is still recorded and graded. Example: `demo/vendor-widget.ts`. |

`npm run certify -- --agent <id>` checks the connection before a real run: the agent answers, it answers fast enough, its actions reach our fake company and two conversations at the same time do not mix.

After a run, each agent has a **vendor report** page: its scores, its failure reasons and every failed task with the step that proves it. The vendor can mark a failure as a setup problem (say, their knowledge base was not loaded). Marked tasks are re-run as a new run. Scores are never edited, so both results stay on record.

## Watching for changes

Vendors update their agents all the time, so a score from three months ago may be wrong today. `npm run monitor` compares each agent's latest run with its previous run on the same benchmark and reports a change only when the paired bootstrap is 95% sure. It exits with code 2 on a drop, so a scheduled job can alert someone. `.github/workflows/monitor.yml` runs it every week.

## Tech stack

| Tool | What it is used for |
|---|---|
| TypeScript, Node.js 24 | All the code. Node 24 has SQLite built in (`node:sqlite`), so there is no database to install. |
| Anthropic SDK | Calls to Claude for the agents, the simulated customer and the judge. |
| zod | Fixed answer format for the judge and checks on API input. |
| SQLite | Runs, the job queue, trial results, human labels, vendor flags. |
| Next.js 16 (React) | The web UI and its API routes. Pages read SQLite directly on the server. |
| Playwright | Drives a real Chrome browser to test chat widgets. |
| Vitest | 27 automated tests. |
| tsx | Runs the TypeScript command-line tools without a build step. |
| MCP SDK | An MCP server, so Claude Code can start runs and read results. |
| GitHub Actions | CI on every push and the weekly drift check. |

There is no agent framework (LangChain, LangGraph and so on). The agent loop is about 50 lines written by hand, which keeps every step visible and recorded.

## Techniques used

| Technique | In one sentence |
|---|---|
| Simulated user | An AI plays the customer, so conversations branch like real ones. |
| Tool-use environment | The agent works in a fake company through tools, like in the tau2-bench research benchmark. |
| State-based grading | Check the database, not the agent's words. |
| Side-effect diff | Anything changed that was not asked for is a failure. |
| Trajectory checks | Rules over the recorded steps catch false claims and guessing, with no AI. |
| LLM-as-judge | An AI grades the conversation against a written rubric and cites the step. |
| Structured output | The judge must answer in a fixed format, so its answer can be stored and checked. |
| Judge calibration | Cohen's kappa between the judge and human labels. |
| Self-consistency | The judge grades the same conversation twice to find unclear rules. |
| pass^k vs pass@k | Measures reliability, not just ability. |
| Bootstrap confidence interval | Error bars on every rate. |
| Paired bootstrap, tie groups | Honest rankings that do not order agents by luck. |
| Benchmark versioning | The comparability key stops unfair comparisons. |
| Durable job queue | Retries, parallel workers and resume after a crash. |
| Feature flags | Changes to grading are switched on in `flags.json` and saved with every run. |
| CI eval gate | A pull request fails if scores drop compared with a saved baseline. |
| Drift monitoring | Weekly re-runs catch an agent that got worse. |
| Browser testing | Playwright tests an agent through its real chat widget. |
| Refusal fallback | If Claude Opus declines a request, the API retries it on a fallback model in the same call. |

## Where things are

```
src/core        runner, job queue and workers, SQLite store, feature flags, simulated customer, Claude client
src/agents      the agent interface and the four kinds of agents
src/env         the fake company as a web API, for widgets
src/categories  retail-support and it-helpdesk: policy, data, tools, scenarios, rubric
src/graders     checks with no AI, trajectory checks, AI judge
src/metrics     scores, statistics, judge calibration, drift
src/cli         command-line tools: eval, report, gate, certify, monitor, calibrate
src/mcp         MCP server
app             web UI (Next.js) and its API routes
demo            example vendor agent (web endpoint) and example vendor chat widget
tests           automated tests
```

## Running it

```bash
npm install
npm test                       # tests, no API key needed (the widget test uses your local Chrome)
npm run eval -- --offline      # offline run: scripted customers, rules bot, no cost
```

For live runs, put `ANTHROPIC_API_KEY` in `.env` (see `.env.example`) or sign in with `ant auth login`. Then:

```bash
npm run eval -- --trials 3                                   # all agents, retail support, 3 repeats
npm run eval -- --category it-helpdesk --agents claude-fast  # another company, one agent
npm run report                                               # scores of the latest run
npm run monitor                                              # compare with the previous run
npm run dev                                                  # web UI on http://localhost:3000
```

Testing a chat widget:

```bash
npm run vendor-widget                                        # example vendor site on port 8788
VENDOR_WIDGET_URL=http://localhost:8788 npm run certify -- --agent vendor-widget
VENDOR_WIDGET_URL=http://localhost:8788 npm run eval -- --agents vendor-widget,claude-fast --trials 1
```

**What is in the UI**

| Page | What you see |
|---|---|
| Runs (home) | All runs and a form to start a new one. |
| A run | The leaderboard with ties, a quality vs cost chart, why tasks failed, judge results per rule and a grid where each square is one trial. |
| A trial (click a square) | The whole conversation step by step, with judge notes and trajectory findings on the step they refer to. On the right: check results, what changed in the database and a form to grade it yourself. |
| Vendor report ("report" next to an agent) | Failed tasks with evidence, "Flag setup issue" and "Re-run". |
| Review queue | Conversations where the checks disagree, for a person to grade. |
| Judge calibration | How often the judge agrees with your grades. |
| Drift monitor | Whether each agent got better or worse since its last run. |

## CI

`.github/workflows/eval.yml` runs on every push and pull request:

1. type check, tests and build
2. an offline run, compared with `eval/baseline.offline.json`. This protects the grading code itself.
3. on `main`, if an API key secret is set, a live run compared with a live baseline

The check fails if any agent's score, success rate, pass^k or policy rate drops by more than 5 points, or if the benchmark changed since the baseline. To accept new numbers on purpose:

```bash
npm run gate -- --baseline eval/baseline.offline.json --write
```

## Using it from Claude Code

`.mcp.json` registers the project as an MCP server (`npm run mcp`) with tools to list categories, start a run, check its status, list failures and read a trajectory. Two skills in `.claude/skills/` describe common jobs step by step:

- `onboard-agent`: connect a vendor agent, certify it, run it next to a reference agent and summarize where it fails
- `add-category`: add a new kind of company without weakening the tests

## Why it is built this way

- **Why a simulated customer instead of fixed messages?** Real conversations branch: the agent asks for an email, the customer pushes back after a "no". A fixed script is kept for offline runs so CI stays free and repeatable.
- **Why checks with no AI next to the judge?** They are cheap and exact and never change their mind. The judge covers what simple rules cannot. The review queue uses the places where the two disagree.
- **Why ties?** Publishing an order the data does not support misleads buyers and invites disputes from vendors.
- **Why SQLite?** No setup and one file, which suits a local tool and CI. The tables map directly to Postgres when several machines need to share the queue.
- **What could come next:** agents that run code in a sandbox, voice agents over a simulated phone line and very long scenarios on a workflow engine.
