import { list, parseArgs } from "./args";
import { createEvalRun, executeRun } from "../core/dispatch";
import { getRun } from "../core/store";
import { printScorecard } from "./print";

/**
 * npm run eval -- [--category retail-support] [--agents claude-strong,rules-bot]
 *                 [--scenarios refund-in-window,...] [--trials 3] [--concurrency 4] [--offline]
 * npm run eval -- --resume <runId>
 */
const { flags } = parseArgs();

async function main() {
  let runId: string;
  if (typeof flags.resume === "string") {
    runId = flags.resume;
    if (!getRun(runId)) throw new Error(`No run ${runId}`);
    console.log(`Resuming ${runId}`);
  } else {
    const run = createEvalRun({
      categoryId: typeof flags.category === "string" ? flags.category : "retail-support",
      agentIds: list(flags.agents),
      scenarioIds: list(flags.scenarios),
      trials: flags.trials ? Number(flags.trials) : undefined,
      concurrency: flags.concurrency ? Number(flags.concurrency) : undefined,
      offline: flags.offline ? true : undefined,
    });
    runId = run.id;
    console.log(`Created ${run.id}: ${run.totalTrials} trials${run.config.offline ? " (offline: scripted users, no judge)" : ""}`);
  }
  await executeRun(runId, (p) => {
    const l = p.last!;
    process.stdout.write(`  [${p.done + p.failed}/${p.total}] ${l.scenarioId} / ${l.agentId} #${l.trial} ${l.success ? "ok" : "FAIL"}\n`);
  });
  printScorecard(runId);
  console.log(`\nOpen it in the UI: /runs/${runId}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
