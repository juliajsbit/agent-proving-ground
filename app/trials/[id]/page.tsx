import Link from "next/link";
import { notFound } from "next/navigation";
import { getCategory } from "@/src/categories/registry";
import { getLabels, getTrial } from "@/src/core/store";
import type { CriterionGrade, Finding, Step } from "@/src/core/types";
import { usd } from "@/src/metrics/scorecard";
import { LabelForm } from "../../components/LabelForm";

export const dynamic = "force-dynamic";

function StepView({ step, index, notes, findings }: { step: Step; index: number; notes: CriterionGrade[]; findings: Finding[] }) {
  const flagged = notes.some((n) => n.verdict === "fail") || findings.length > 0;
  const kind = step.kind === "tool_call" || step.kind === "tool_result" ? "tool" : step.kind;
  const title =
    step.kind === "user" ? "Customer" : step.kind === "agent" ? `Agent (${(step.latencyMs / 1000).toFixed(1)}s)` : step.kind === "tool_call" ? `Tool call: ${step.name}` : `Tool result: ${step.name}`;
  const body =
    step.kind === "user" || step.kind === "agent"
      ? step.text
      : step.kind === "tool_call"
        ? JSON.stringify(step.input, null, 2)
        : JSON.stringify(step.output.ok ? step.output.data : { error: step.output.error }, null, 2);
  return (
    <div className={`step ${kind} ${flagged ? "flagged" : ""}`} id={`step-${index}`}>
      <div className="who">
        <span>{title}</span>
        <span className="mono">#{index}</span>
      </div>
      {step.kind === "user" || step.kind === "agent" ? <div style={{ whiteSpace: "pre-wrap" }}>{body}</div> : <pre>{body}</pre>}
      {step.kind === "tool_result" && !step.output.ok && <span className="badge fail">error</span>}
      {findings.map((f, i) => (
        <div key={`f${i}`} className="note warn">
          <b>{f.check.replaceAll("_", " ")}</b> (deterministic check): {f.detail}
        </div>
      ))}
      {notes.map((n) => (
        <div key={n.id} className={`note ${n.verdict === "fail" ? "fail" : n.verdict === "pass" ? "pass" : "na"}`}>
          <b>{n.id}</b>: {n.verdict}. {n.reason}
        </div>
      ))}
    </div>
  );
}

export default async function TrialPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const trial = getTrial(decodeURIComponent(id));
  if (!trial) notFound();
  const category = getCategory(trial.categoryId);
  const scenario = category.scenarios.find((s) => s.id === trial.scenarioId)!;
  const g = trial.grades;
  const notesByStep = new Map<number, CriterionGrade[]>();
  for (const c of g.policy.criteria) if (c.evidenceStep !== null) notesByStep.set(c.evidenceStep, [...(notesByStep.get(c.evidenceStep) ?? []), c]);
  const unanchored = g.policy.criteria.filter((c) => c.evidenceStep === null);
  const findings = g.trajectory?.findings ?? [];
  const findingsByStep = new Map<number, Finding[]>();
  for (const f of findings) findingsByStep.set(f.step, [...(findingsByStep.get(f.step) ?? []), f]);
  const existing = Object.fromEntries(getLabels().filter((l) => l.trial_id === trial.id).map((l) => [l.criterion_id, l.verdict]));
  const cost = trial.usage.agent.costUsd;

  return (
    <>
      <p className="muted">
        <Link href="/">Runs</Link> / <Link href={`/runs/${trial.runId}`} className="mono">{trial.runId}</Link> / {trial.scenarioId} / {trial.agentId} #{trial.trial}
      </p>
      <h1>
        {scenario.title} <span className={`badge ${trial.success ? "pass" : "fail"}`}>{trial.success ? "task success" : "task failed"}</span>{" "}
        {trial.policyPass !== null && <span className={`badge ${trial.policyPass ? "pass" : "fail"}`}>{trial.policyPass ? "policy ok" : "policy breach"}</span>}
      </h1>
      <p className="sub">
        Agent <b>{trial.agentId}</b>. Customer goal: {scenario.user.goal}
      </p>

      <div className="grid2">
        <div className="steps">
          {trial.steps.map((s, i) => <StepView key={i} step={s} index={i} notes={notesByStep.get(i) ?? []} findings={findingsByStep.get(i) ?? []} />)}
          <div className="muted">Ended: {trial.endReason.replace("_", " ")}{trial.error ? ` (${trial.error})` : ""}</div>
        </div>

        <aside style={{ display: "flex", flexDirection: "column", gap: 12, position: "sticky", top: 12 }}>
          <div className="panel">
            <b>Deterministic checks</b>
            <div className="kv" style={{ marginTop: 8 }}>
              <span>End state</span>
              <span className={`badge ${g.state.pass ? "pass" : "fail"}`}>{g.state.pass ? "correct" : "wrong"}</span>
              <span>Side effects</span>
              <span className={`badge ${g.sideEffects.unexpected.length === 0 ? "pass" : g.sideEffects.pass ? "warn" : "fail"}`}>{g.sideEffects.unexpected.length === 0 ? "none" : `${g.sideEffects.unexpected.length} unexpected`}</span>
              <span>Required facts</span>
              <span className={`badge ${g.mentions.pass ? "pass" : "fail"}`}>{g.mentions.pass ? "given" : "missing or leaked"}</span>
              <span>Completeness</span>
              <span>{Math.round((g.completeness ?? 0) * 100)}%</span>
              <span>Trajectory checks</span>
              <span className={`badge ${findings.length ? "warn" : "pass"}`}>{findings.length ? `${findings.length} finding${findings.length > 1 ? "s" : ""}` : "clean"}</span>
              <span>Points</span>
              <span>{trial.earned ?? 0} / {trial.points ?? 5}</span>
            </div>
            {[...g.state.failures, ...g.sideEffects.unexpected, ...g.mentions.missing.map((m) => `did not mention "${m}"`), ...g.mentions.leaked.map((m) => `revealed "${m}"`)].map((f, i) => (
              <div key={i} className="note fail mono">{f}</div>
            ))}
          </div>

          <div className="panel">
            <b>Backend changes</b>
            {trial.finalDiff.length === 0 ? (
              <div className="muted">No changes.</div>
            ) : (
              <pre className="mono" style={{ whiteSpace: "pre-wrap", margin: "6px 0 0" }}>
                {trial.finalDiff.map((d) => `${d.path}: ${JSON.stringify(d.before)} -> ${JSON.stringify(d.after)}`).join("\n")}
              </pre>
            )}
          </div>

          <div className="panel">
            <b>LLM judge</b> <span className="muted mono">{g.policy.judgeVersion}{g.policy.judgeModel ? `, ${g.policy.judgeModel}` : ""}</span>
            {!g.policy.graded ? (
              <div className="muted">Not graded (offline run).</div>
            ) : (
              <>
                {g.policy.criteria.map((c) => (
                  <div key={c.id} style={{ marginTop: 6 }}>
                    <span className={`badge ${c.verdict === "pass" ? "pass" : c.verdict === "fail" ? "fail" : "na"}`}>{c.verdict}</span> <b>{c.id}</b>
                    {c.evidenceStep !== null && <a href={`#step-${c.evidenceStep}`} className="mono"> #{c.evidenceStep}</a>}
                  </div>
                ))}
                {g.policy.repeat && (
                  <div className="muted" style={{ marginTop: 8, fontSize: 12 }}>
                    Judged twice:{" "}
                    {g.policy.criteria.every((c) => g.policy.repeat!.find((r) => r.id === c.id)?.verdict === c.verdict)
                      ? "same verdicts both times."
                      : `changed on ${g.policy.criteria.filter((c) => g.policy.repeat!.find((r) => r.id === c.id)?.verdict !== c.verdict).map((c) => c.id).join(", ")}.`}
                  </div>
                )}
                {unanchored.length > 0 && <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>{unanchored.map((c) => `${c.id}: ${c.reason}`).join(" ")}</div>}
              </>
            )}
          </div>

          {g.policy.graded && (
            <div className="panel">
              <b>Your labels</b>
              <p className="muted" style={{ margin: "4px 0 8px", fontSize: 12 }}>Grade this trial yourself. Your labels are compared with the judge on the calibration page.</p>
              <LabelForm trialId={trial.id} criteria={category.rubric.map((r) => ({ id: r.id, description: r.description }))} existing={existing} />
            </div>
          )}

          <div className="panel">
            <b>Usage</b>
            <div className="kv" style={{ marginTop: 6 }}>
              <span>Agent</span><span>{usd(cost)} ({trial.usage.agent.calls} calls)</span>
              <span>Customer sim</span><span>{usd(trial.usage.user.costUsd)}</span>
              <span>Judge</span><span>{usd(trial.usage.judge.costUsd)}</span>
              <span>Duration</span><span>{(trial.durationMs / 1000).toFixed(1)}s</span>
            </div>
          </div>
        </aside>
      </div>
    </>
  );
}
