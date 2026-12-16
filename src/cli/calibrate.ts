import "./args";
import { getLabels, getTrial } from "../core/store";
import type { TrialResult } from "../core/types";
import { calibrate } from "../metrics/calibration";
import { pct } from "../metrics/scorecard";

/** npm run calibrate - judge vs human agreement per criterion (labels come from the UI). */
const labels = getLabels();
const trials = [...new Set(labels.map((l) => l.trial_id))].map(getTrial).filter((t): t is TrialResult => t !== null);
const rows = calibrate(trials, labels);
if (rows.length === 0) {
  console.log("No labels yet. Open live trials in the UI and label them in the right panel.");
  process.exit(0);
}
console.log(`${trials.length} trials labeled\n`);
for (const r of rows.sort((a, b) => a.criterionId.localeCompare(b.criterionId))) {
  console.log(`${r.criterionId.padEnd(20)} n=${String(r.n).padEnd(4)} agreement ${pct(r.agreement).padStart(4)}  kappa ${r.kappa === null ? "  -" : r.kappa.toFixed(2)}  judge missed ${r.judgeMissed}  false alarms ${r.judgeFalseAlarm}`);
}
