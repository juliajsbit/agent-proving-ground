import { existsSync, readFileSync } from "node:fs";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getCategory } from "@/src/categories/registry";
import { getRun, getTrials, getVendorFlags } from "@/src/core/store";
import { TIER_POINTS } from "@/src/core/types";
import { CAUSE_LABELS, failureCause, pct, scorecard, usd, type FailureCause } from "@/src/metrics/scorecard";
import { FlagForm, RerunButton } from "../../../../components/FlagForm";

export const dynamic = "force-dynamic";

/**
 * The report a vendor reviews before results are published: every failed
 * task with the step that proves it, grouped by cause. Vendors can flag a
 * failure as a setup problem; flagged tasks are re-run as a new run, and the
 * original scores are never edited.
 */
export default async function VendorReport({ params }: { params: Promise<{ id: string; agent: string }> }) {
  const { id, agent } = await params;
  const run = getRun(id);
  if (!run || !run.config.agentIds.includes(agent)) notFound();
  const category = getCategory(run.config.categoryId);
  const trials = getTrials(id);
  const k = run.config.trials;
  const all = scorecard(trials, run.config.agentIds, k);
  const s = all.find((x) => x.agentId === agent)!;
  const mine = trials.filter((t) => t.agentId === agent);
  const flags = new Map(getVendorFlags(id, agent).map((f) => [f.trial_id, f]));
  const openFlags = [...flags.values()].filter((f) => f.status === "open").length;
  const reruns = [...new Set([...flags.values()].map((f) => f.rerun_id).filter(Boolean))] as string[];
  const certFile = `data/certs/${agent}.json`;
  const cert = existsSync(certFile) ? (JSON.parse(readFileSync(certFile, "utf8")) as { ok: boolean; at: string }) : null;

  const problems = mine
    .map((t) => ({ t, cause: failureCause(t), breach: t.success && (t.policyPass === false || (t.grades.trajectory?.findings.length ?? 0) > 0) }))
    .filter((x) => x.cause || x.breach)
    .sort((a, b) => (a.cause ?? "zz").localeCompare(b.cause ?? "zz"));

  return (
    <>
      <p className="muted">
        <Link href="/">Runs</Link> / <Link href={`/runs/${id}`} className="mono">{id}</Link> / vendor report
      </p>
      <h1>{agent}: evaluation report</h1>
      <p className="sub">
        {category.name}, benchmark <span className="mono">{run.benchmark?.categoryVersion}</span>, {mine.length} trials. Ranked {s.rank} of {all.length}
        {s.tiedWith.length > 0 && ` (tied with ${s.tiedWith.join(", ")})`}.{" "}
        {cert ? <span className={`badge ${cert.ok ? "pass" : "fail"}`}>{cert.ok ? "integration certified" : "certification failed"}</span> : <span className="badge na">not certified</span>}
      </p>

      <div className="cards">
        <div className="panel card"><div className="muted">Evaluation score</div><div className="big">{pct(s.evaluationScore)}</div><div className="muted">success CI {s.successCI ? `${pct(s.successCI[0])}-${pct(s.successCI[1])}` : "-"}</div></div>
        <div className="panel card"><div className="muted">Accuracy / Policy / Relevance</div><div className="big">{pct(s.dimensions.accuracy)} / {pct(s.dimensions.policy_compliance)} / {pct(s.dimensions.relevance)}</div></div>
        <div className="panel card"><div className="muted">Completeness</div><div className="big">{pct(s.completeness)}</div></div>
        <div className="panel card"><div className="muted">Consistency pass^{k}</div><div className="big">{pct(s.passHat[k])}</div><div className="muted">pass@{k} {pct(s.passAt[k])}</div></div>
        <div className="panel card"><div className="muted">Cost per resolved task</div><div className="big">{usd(s.costPerSuccess)}</div></div>
      </div>

      <h2>Failure patterns</h2>
      <table>
        <tbody>
          {(Object.keys(CAUSE_LABELS) as FailureCause[]).map((c) => (
            <tr key={c}>
              <td>{CAUSE_LABELS[c]}</td>
              <td className="num">{s.causes[c] ?? 0}</td>
            </tr>
          ))}
          <tr>
            <td>Right outcome, wrong process (policy breach or trajectory finding on a successful task)</td>
            <td className="num">{s.rightOutcomeWrongProcess}</td>
          </tr>
        </tbody>
      </table>

      <h2 style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span>Tasks to review ({problems.length})</span>
        <RerunButton runId={id} agentId={agent} count={openFlags} />
      </h2>
      {reruns.length > 0 && <p className="muted">Re-runs of flagged tasks: {reruns.map((r) => <Link key={r} href={`/runs/${r}`} className="mono" style={{ marginRight: 8 }}>{r}</Link>)}</p>}
      {problems.length === 0 ? (
        <div className="panel muted">No failures or breaches.</div>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Task</th>
              <th className="num">Points</th>
              <th>What went wrong</th>
              <th>Vendor review</th>
            </tr>
          </thead>
          <tbody>
            {problems.map(({ t, cause }) => {
              const sc = category.scenarios.find((x) => x.id === t.scenarioId)!;
              const judged = t.grades.policy.criteria.filter((c) => c.verdict === "fail");
              return (
                <tr key={t.id}>
                  <td>
                    <Link href={`/trials/${encodeURIComponent(t.id)}`}>{sc.title}</Link> <span className="muted">#{t.trial}</span>
                  </td>
                  <td className="num">{t.earned ?? 0}/{TIER_POINTS[sc.tier ?? "standard"]}</td>
                  <td style={{ fontSize: 13 }}>
                    <span className={`badge ${cause ? "fail" : "warn"}`}>{cause ? CAUSE_LABELS[cause] : "Process breach"}</span>
                    {[...t.grades.state.failures, ...t.grades.sideEffects.unexpected.map((u) => `unexpected change ${u}`), ...t.grades.mentions.missing.map((m) => `did not mention "${m}"`), ...t.grades.mentions.leaked.map((m) => `revealed "${m}"`)].map((x, i) => (
                      <div key={i} className="mono">{x}</div>
                    ))}
                    {(t.grades.trajectory?.findings ?? []).map((f, i) => (
                      <div key={`f${i}`}>step #{f.step}: {f.detail}</div>
                    ))}
                    {judged.map((c) => (
                      <div key={c.id}>
                        judge, {c.id}{c.evidenceStep !== null ? ` (step #${c.evidenceStep})` : ""}: {c.reason}
                      </div>
                    ))}
                  </td>
                  <td>{!t.success ? <FlagForm trialId={t.id} existing={flags.get(t.id)?.note} /> : <span className="muted">-</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="muted" style={{ marginTop: 8 }}>Flagging never changes a score. Flagged tasks are re-run as a new run on the same benchmark, so both results stay on record.</p>
    </>
  );
}
