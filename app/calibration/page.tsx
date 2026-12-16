import Link from "next/link";
import { getLabels, getTrial } from "@/src/core/store";
import type { TrialResult } from "@/src/core/types";
import { calibrate } from "@/src/metrics/calibration";
import { pct } from "@/src/metrics/scorecard";

export const dynamic = "force-dynamic";

const kappaBadge = (k: number | null) => (k === null ? "na" : k >= 0.8 ? "pass" : k >= 0.6 ? "warn" : "fail");

export default function CalibrationPage() {
  const labels = getLabels();
  const trials = [...new Set(labels.map((l) => l.trial_id))].map(getTrial).filter((t): t is TrialResult => t !== null);
  const rows = calibrate(trials, labels).sort((a, b) => a.criterionId.localeCompare(b.criterionId));

  return (
    <>
      <h1>Judge calibration</h1>
      <p className="sub">
        Can we trust the LLM judge? Label trials yourself (open any live trial and use the panel on the right), then compare with the judge here.
        Cohen&apos;s kappa corrects raw agreement for chance: 0.8+ is strong, below 0.6 means the criterion should not gate a release until its rubric or judge prompt is fixed.
      </p>
      {rows.length === 0 ? (
        <div className="panel muted">No labels yet. {trials.length === 0 && "Run a live eval first, then label a few trials."}</div>
      ) : (
        <>
          <p className="muted">{trials.length} trials labeled.</p>
          <table>
            <thead>
              <tr>
                <th>Criterion</th>
                <th className="num">Labeled</th>
                <th className="num">Agreement</th>
                <th className="num">Kappa</th>
                <th className="num" title="Judge passed it, human failed it: breaches that slip through">Judge missed</th>
                <th className="num" title="Judge failed it, human passed it">False alarms</th>
                <th>Disagreements</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.criterionId}>
                  <td><b>{r.criterionId}</b></td>
                  <td className="num">{r.n}</td>
                  <td className="num">{pct(r.agreement)}</td>
                  <td className="num"><span className={`badge ${kappaBadge(r.kappa)}`}>{r.kappa === null ? "-" : r.kappa.toFixed(2)}</span></td>
                  <td className="num">{r.judgeMissed ? <span className="badge fail">{r.judgeMissed}</span> : 0}</td>
                  <td className="num">{r.judgeFalseAlarm}</td>
                  <td>
                    {r.disagreements.slice(0, 6).map((d) => (
                      <div key={d.trialId}>
                        <Link href={`/trials/${encodeURIComponent(d.trialId)}`} className="mono">{d.trialId.split(":").slice(1).join(" / ")}</Link>{" "}
                        <span className="muted">judge {d.judge}, you {d.human}</span>
                      </div>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted" style={{ marginTop: 8 }}>With few labels kappa swings a lot. Treat it as a direction until each criterion has 30+ labels, including some fails.</p>
        </>
      )}
    </>
  );
}
