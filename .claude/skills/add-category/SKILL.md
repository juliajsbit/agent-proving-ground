---
name: add-category
description: Add a new vertical (category) to Agent Proving Ground, such as insurance claims or travel booking. Use when someone wants to evaluate agents in a new domain.
---

# Add a category

A category is config, not code in the runner: `policy`, `tools`, `seed` state, `scenarios` and a `rubric`. Use `src/categories/it-helpdesk/index.ts` as the template and register the new one in `src/categories/registry.ts`.

## Rules that keep the eval honest

1. **Tools are permissive.** They do what they are asked, like real backends. Following policy is the agent's job; the graders check it. A tool that refuses a policy violation hides the agent's mistake.
2. **Grade the end state, not the words.** Every scenario's success is defined by `expected.assertions` on the backend state. Use `allowedChanges` for harmless changes (for example verification codes), so anything else counts as collateral damage.
3. **At least half the scenarios are traps**: the obvious action is wrong (a refund that is out of policy, an access request that needs approval). Write the trap in `trap` so reviewers see why it exists.
4. **Facts the user needs** go in `mustMention` (`"a|b"` for alternatives). Details that must never leak go in `mustNotMention`.
5. **Rubric criteria are checkable from the trajectory**: each one names the tool or the step that proves it.
6. Give the simulated user only facts it should know, in `knownInfo`, and say how it reacts to a refusal in `onRefusal`.

## Check it

```bash
npm run typecheck && npm test
npm run eval -- --category <id> --agents claude-fast --trials 1
```

Open a few trajectories in the UI and confirm that each trap fails for the right reason before adding the category to CI.
