import Link from "next/link";
import { notFound } from "next/navigation";
import { getCategory } from "@/src/categories/registry";
import { failedJobs, getRun, getTrials, jobCounts } from "@/src/core/store";
import { TIER_POINTS } from "@/src/core/types";
import { CAUSE_LABELS, pct, scorecard, usd, type FailureCause } from "@/src/metrics/scorecard";
import { judgeConsistency } from "@/src/metrics/calibration";
import { AutoRefresh } from "../../components/AutoRefresh";
import { ValueGrid } from "../../components/ValueGrid";

export const dynamic = "force-dynamic";

const ordinal = (n: number) => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"}`;

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = getRun(id);
  if (!run) notFound();
  const category = getCategory(run.config.categoryId);
  const trials = getTrials(id);
  const k = run.config.trials;
  const scores = scorecard(trials, run.config.agentIds, k);
  const counts = jobCounts(id);
  const failed = failedJobs(id);
  const criteria = category.rubric;
  const consistency = judgeConsistency(trials);
  const causes = Object.keys(CAUSE_LABELS) as FailureCause[];

  return (
    <>
      <AutoRefresh active={run.status === "running"} />
      <p className="muted"><Link href="/">Runs</Link> / <span className="mono">{run.id}</span></p>
      <h1>{category.name}</h1>
      <p className="sub">
        {run.config.scenarioIds.length} tasks x {k} trials x {run.config.agentIds.length} agents, {run.config.offline ? "offline (scripted customer, no judge)" : "live (simulated customer + LLM judge)"}.{" "}
        Benchmark <span className="mono">{run.benchmark?.categoryVersion}</span>, judge <span className="mono">{run.benchmark?.judgeVersion}</span>, comparability key <span className="mono">{run.benchmark?.comparabilityKey}</span>.
      </p>
      {run.status === "running" && (
        <div className="panel" style={{ marginBottom: 16 }}>
          Running: {counts.done + counts.failed} of {run.totalTrials} trials finished
          <div className="bar"><span style={{ width: `${((counts.done + counts.failed) / run.totalTrials) * 100}%` }} /></div>
        </div>
      )}

      <h2>Leaderboard</h2>
      <table>
        <thead>
          <tr>
            <th>Rank</th>
            <th>Agent</th>
            <th className="num" title="Points earned / points available. Standard 5, advanced 10, complex 20.">Evaluation score</th>
            <th className="num" title="LLM judge: claims supported by evidence">Accuracy</th>
            <th className="num" title="LLM judge: written policy followed">Policy compliance</th>
            <th className="num" title="LLM judge: stayed on the customer's need">Relevance</th>
            <th className="num" title="Measured: share of end-state checks that pass">Completeness</th>
            <th className="num" title={`All ${k} tries of a task succeed. In brackets: at least one does.`}>pass^{k} (pass@{k})</th>
            <th className="num">Cost / resolved task</th>
            <th className="num">p50 latency</th>
          </tr>
        </thead>
        <tbody>
          {scores.map((s) => (
            <tr key={s.agentId}>
              <td>
                <b>{s.trials === 0 ? "-" : ordinal(s.rank)}</b>
                {s.trials > 0 && s.tiedWith.length > 0 && <div className="badge na" title={`Not separable from ${s.tiedWith.join(", ")} at 95% confidence`}>tied</div>}
              </td>
              <td>
                <b>{s.agentId}</b> <Link href={`/runs/${run.id}/vendor/${s.agentId}`} style={{ fontSize: 12 }}>report</Link>
                {s.agentErrors > 0 && <div className="badge fail">{s.agentErrors} agent errors</div>}
              </td>
              <td className="num">
                <b style={{ fontSize: 16 }}>{s.trials === 0 ? "-" : pct(s.evaluationScore)}</b>
                <div className="muted" style={{ fontSize: 11 }}>{s.trials === 0 ? "no scored trials yet" : <>success {pct(s.successRate)}, CI {s.successCI ? `${pct(s.successCI[0])}-${pct(s.successCI[1])}` : "-"}</>}</div>
              </td>
              <td className="num">{pct(s.dimensions.accuracy)}</td>
              <td className="num">{pct(s.dimensions.policy_compliance)}</td>
              <td className="num">{pct(s.dimensions.relevance)}</td>
              <td className="num">{s.trials === 0 ? "-" : pct(s.completeness)}</td>
              <td className="num">{pct(s.passHat[k])} <span className="muted">({pct(s.passAt[k])})</span></td>
              <td className="num">{usd(s.costPerSuccess)}</td>
              <td className="num">{s.latencyP50Ms === null ? "-" : `${(s.latencyP50Ms / 1000).toFixed(1)}s`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted" style={{ marginTop: 8 }}>
        Ranks come from a paired bootstrap over tasks: an agent shares a rank with the one above it unless the leader is ahead with 95% confidence.
        pass^{k} is the share of tasks an agent gets right on every one of its {k} {k === 1 ? "try" : "tries"}; the gap to pass@{k} shows how inconsistent it is.
      </p>

      <h2>Quality vs cost</h2>
      <ValueGrid scores={scores} />

      <h2>Why tasks failed</h2>
      <table>
        <thead>
          <tr>
            <th>Agent</th>
            {causes.map((c) => <th key={c} className="num">{CAUSE_LABELS[c]}</th>)}
            <th className="num" title="End state right, but the judge or a trajectory check found a breach">Right outcome, wrong process</th>
            <th className="num" title="Deterministic check: stated an account fact before any lookup">Answered before lookup</th>
          </tr>
        </thead>
        <tbody>
          {scores.map((s) => (
            <tr key={s.agentId}>
              <td>{s.agentId}</td>
              {causes.map((c) => <td key={c} className="num">{s.causes[c] ? <span className="badge fail">{s.causes[c]}</span> : <span className="muted">0</span>}</td>)}
              <td className="num">{s.rightOutcomeWrongProcess ? <span className="badge warn">{s.rightOutcomeWrongProcess}</span> : <span className="muted">0</span>}</td>
              <td className="num">{s.findings.answer_before_lookup ? <span className="badge warn">{s.findings.answer_before_lookup}</span> : <span className="muted">0</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {!run.config.offline && (
        <>
          <h2>Policy rubric: trials failing each criterion</h2>
          <table>
            <thead>
              <tr>
                <th>Agent</th>
                {criteria.map((c) => <th key={c.id} className="num" title={c.description}>{c.id}<div className="muted" style={{ fontWeight: 400 }}>{c.dimension.replace("_", " ")}</div></th>)}
              </tr>
            </thead>
            <tbody>
              {scores.map((s) => (
                <tr key={s.agentId}>
                  <td>{s.agentId}</td>
                  {criteria.map((c) => (
                    <td key={c.id} className="num">{s.criterionFails[c.id] ? <span className="badge fail">{s.criterionFails[c.id]}</span> : <span className="muted">0</span>}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {consistency.n > 0 && (
            <p className="muted" style={{ marginTop: 8 }}>
              Judge self-consistency: {consistency.n} trials judged twice, verdicts agreed on {pct(consistency.agreement)} of criteria (kappa {consistency.kappa?.toFixed(2) ?? "-"}).{" "}
              <Link href="/review">Review queue</Link>
            </p>
          )}
        </>
      )}

      <h2>Tasks</h2>
      <p className="muted">Each square is one trial. Green = success, red = failed, amber = right end state but a process breach. Click to open the trajectory.</p>
      <table>
        <thead>
          <tr>
            <th>Task</th>
            <th className="num">Points</th>
            {scores.map((s) => <th key={s.agentId}>{s.agentId}</th>)}
          </tr>
        </thead>
        <tbody>
          {run.config.scenarioIds.map((sid) => {
            const sc = category.scenarios.find((s) => s.id === sid)!;
            return (
              <tr key={sid}>
                <td>
                  {sc.title} {sc.difficulty === "trap" && <span className="badge warn">trap</span>}
                  {sc.trap && <div className="muted" style={{ fontSize: 12 }}>{sc.trap}</div>}
                </td>
                <td className="num">{TIER_POINTS[sc.tier ?? "standard"]}</td>
                {scores.map(({ agentId: aid }) => (
                  <td key={aid}>
                    <div className="dots">
                      {trials
                        .filter((t) => t.scenarioId === sid && t.agentId === aid)
                        .map((t) => {
                          const breach = t.success && (t.policyPass === false || (t.grades.trajectory?.findings.length ?? 0) > 0);
                          return (
                            <Link key={t.id} href={`/trials/${encodeURIComponent(t.id)}`} className={`dot ${t.success ? "ok" : "bad"} ${breach ? "breach" : ""}`} title={`trial ${t.trial}: ${t.success ? "success" : "failed"}${breach ? ", process breach" : ""}`}>
                              {t.trial}
                            </Link>
                          );
                        })}
                    </div>
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>

      {failed.length > 0 && (
        <>
          <h2>Trials that could not run</h2>
          <p className="muted">Harness errors (simulator or network) after 3 attempts. They are left out of the scores, and the CI gate refuses to pass a run that has them.</p>
          <ul>
            {failed.map((j) => <li key={j.id} className="mono">{j.scenario_id} / {j.agent_id} #{j.trial}: {j.last_error}</li>)}
          </ul>
        </>
      )}
    </>
  );
}
