import "./args";
import { getTrials, listRuns } from "../core/store";
import { detectDrift } from "../metrics/drift";
import { pct } from "../metrics/scorecard";

/**
 * npm run monitor - compares every agent's latest run with its previous run on
 * the same benchmark. Exits 2 when any agent regressed, so a scheduled job can alert.
 */
const rows = detectDrift(listRuns(), getTrials);
if (rows.length === 0) {
  console.log("No finished runs yet.");
  process.exit(0);
}
for (const r of rows) {
  const change = r.change === null ? "" : ` ${r.change >= 0 ? "+" : ""}${Math.round(r.change * 100)} pts (CI ${pct(r.ci![0])} to ${pct(r.ci![1])})`;
  console.log(`${r.status.toUpperCase().padEnd(22)} ${r.agentId.padEnd(16)} ${r.categoryId.padEnd(16)} ${r.previous ? `${pct(r.previous.score)} -> ` : ""}${pct(r.current.score)}${change}`);
}
process.exit(rows.some((r) => r.status === "regressed") ? 2 : 0);
