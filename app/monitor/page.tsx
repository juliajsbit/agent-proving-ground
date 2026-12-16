import Link from "next/link";
import { getTrials, listRuns } from "@/src/core/store";
import { detectDrift } from "@/src/metrics/drift";
import { pct } from "@/src/metrics/scorecard";

export const dynamic = "force-dynamic";

const badge = { improved: "pass", regressed: "fail", "no significant change": "na", "first run": "na" } as const;

export default function MonitorPage() {
  const rows = detectDrift(listRuns(), getTrials);
  return (
    <>
      <h1>Drift monitor</h1>
      <p className="sub">
        Vendors update their agents all the time. Each agent&apos;s latest run is compared with its previous run on the same benchmark (same comparability key).
        A change is called only when a paired bootstrap over tasks is 95% sure, so normal run-to-run noise does not trigger a re-evaluation.
        Schedule <span className="mono">npm run eval</span> and <span className="mono">npm run monitor</span> (exits 2 on a regression) to catch changes between refreshes.
      </p>
      {rows.length === 0 ? (
        <div className="panel muted">No finished runs yet.</div>
      ) : (
        <table>
          <thead>
            <tr><th>Agent</th><th>Category</th><th className="num">Previous</th><th className="num">Latest</th><th className="num">Change (95% CI)</th><th>Status</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.agentId}-${r.comparabilityKey}`}>
                <td><b>{r.agentId}</b></td>
                <td>{r.categoryId} <span className="mono muted">{r.comparabilityKey}</span></td>
                <td className="num">{r.previous ? <Link href={`/runs/${r.previous.runId}`}>{pct(r.previous.score)}</Link> : "-"}</td>
                <td className="num"><Link href={`/runs/${r.current.runId}`}>{pct(r.current.score)}</Link></td>
                <td className="num">{r.change === null ? "-" : `${r.change >= 0 ? "+" : ""}${Math.round(r.change * 100)} pts (${pct(r.ci![0])} to ${pct(r.ci![1])})`}</td>
                <td><span className={`badge ${badge[r.status]}`}>{r.status}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
