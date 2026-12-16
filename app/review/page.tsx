import Link from "next/link";
import { getLabels, getTrials, listRuns } from "@/src/core/store";
import { judgeConsistency, reviewQueue } from "@/src/metrics/calibration";
import { pct } from "@/src/metrics/scorecard";

export const dynamic = "force-dynamic";

export default function ReviewPage() {
  // Only the current judge version: verdicts from an older prompt are not worth labeling.
  const allLive = listRuns().filter((r) => !r.config.offline);
  const judgeVersion = allLive[0]?.benchmark?.judgeVersion;
  const live = allLive.filter((r) => r.benchmark?.judgeVersion === judgeVersion).slice(0, 5);
  const trials = live.flatMap((r) => getTrials(r.id));
  const labeled = new Set(getLabels().map((l) => l.trial_id));
  const queue = reviewQueue(trials, labeled);
  const consistency = judgeConsistency(trials);

  return (
    <>
      <h1>Review queue</h1>
      <p className="sub">
        Human review is the expensive part of trusting a judge. This queue starts where graders disagree, so every label you add teaches the most.
        Open a trial, grade it in the right panel, and it leaves the queue. Showing the last {live.length} live run{live.length === 1 ? "" : "s"} graded by <span className="mono">{judgeVersion ?? "-"}</span>. Agreement with the judge shows on the <Link href="/calibration">calibration page</Link>.
      </p>
      <div className="cards" style={{ marginBottom: 16 }}>
        <div className="panel card"><div className="muted">Judged twice</div><div className="big">{consistency.n}</div></div>
        <div className="panel card"><div className="muted">Judge agrees with itself</div><div className="big">{pct(consistency.agreement)}</div><div className="muted">kappa {consistency.kappa?.toFixed(2) ?? "-"}</div></div>
        <div className="panel card"><div className="muted">Labeled by you</div><div className="big">{labeled.size}</div></div>
        <div className="panel card"><div className="muted">Waiting for review</div><div className="big">{queue.length}</div></div>
      </div>
      {queue.length === 0 ? (
        <div className="panel muted">Nothing to review. {trials.length === 0 ? "Run a live eval first." : "Graders agree on every unlabeled trial in the last live runs."}</div>
      ) : (
        <table>
          <thead>
            <tr><th className="num">Priority</th><th>Trial</th><th>Why it is here</th></tr>
          </thead>
          <tbody>
            {queue.map((q) => (
              <tr key={q.trialId}>
                <td className="num"><span className={`badge ${q.priority >= 3 ? "fail" : "warn"}`}>{q.priority}</span></td>
                <td><Link href={`/trials/${encodeURIComponent(q.trialId)}`} className="mono">{q.trialId.split(":").slice(1).join(" / ")}</Link> <span className="muted mono" style={{ fontSize: 11 }}>{q.trialId.split(":")[0]}</span></td>
                <td>{q.reasons.join("; ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
