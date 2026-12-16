import { parseArgs } from "./args";
import { listRuns } from "../core/store";
import { printScorecard } from "./print";

/** npm run report -- [runId]   (default: latest run) */
const { positional } = parseArgs();
const runId = positional[0] ?? listRuns()[0]?.id;
if (!runId) {
  console.error("No runs yet. Start one with `npm run eval`.");
  process.exit(1);
}
printScorecard(runId);
