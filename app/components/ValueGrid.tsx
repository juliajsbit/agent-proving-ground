import type { AgentScore } from "@/src/metrics/scorecard";

/**
 * Quality vs cost per resolved task. G2's grid puts evaluation score against
 * market presence; buyers also ask what a resolution costs, so this puts the
 * same score against cost. Up and to the left is better.
 */
export function ValueGrid({ scores }: { scores: AgentScore[] }) {
  const pts = scores.filter((s) => s.costPerSuccess !== null && s.costPerSuccess > 0);
  // Agents with no model cost nothing; a log axis cannot show 0, so they get their own lane on the left.
  const free = scores.filter((s) => s.costPerSuccess === 0);
  if (pts.length === 0 && free.length === 0) return <p className="muted">No cost data in this run (offline or no successes), so the value grid is empty.</p>;
  const W = 640;
  const H = 300;
  const pad = { l: 56, r: 24, t: 16, b: 44 };
  const costs = pts.length ? pts.map((p) => p.costPerSuccess!) : [0.01];
  const lo = Math.log10(Math.min(...costs) / 2);
  const hi = Math.log10(Math.max(...costs) * 2);
  const lane = free.length ? 64 : 0;
  const logLeft = pad.l + lane;
  const x = (c: number) => (c === 0 ? pad.l + lane / 2 : logLeft + ((Math.log10(c) - lo) / (hi - lo || 1)) * (W - logLeft - pad.r));
  const label = (cx: number) => (cx > W * 0.72 ? { x: cx - 10, anchor: "end" as const } : { x: cx + 10, anchor: "start" as const });
  const y = (s: number) => pad.t + (1 - s) * (H - pad.t - pad.b);
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const costTicks: number[] = [];
  for (let e = Math.floor(lo); e <= Math.ceil(hi); e++) costTicks.push(10 ** e);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", maxWidth: W, background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 10 }} role="img" aria-label="Evaluation score versus cost per resolved task">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="var(--line)" />
          <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--muted)">{Math.round(t * 100)}%</text>
        </g>
      ))}
      {costTicks.filter((c) => Math.log10(c) >= lo && Math.log10(c) <= hi).map((c) => (
        <g key={c}>
          <line x1={x(c)} x2={x(c)} y1={pad.t} y2={H - pad.b} stroke="var(--line)" strokeDasharray="2 3" />
          <text x={x(c)} y={H - pad.b + 16} textAnchor="middle" fontSize="11" fill="var(--muted)">${c >= 1 ? c.toFixed(0) : c.toPrecision(1)}</text>
        </g>
      ))}
      {lane > 0 && (
        <g>
          <line x1={logLeft} x2={logLeft} y1={pad.t} y2={H - pad.b} stroke="var(--line)" />
          <text x={pad.l + lane / 2} y={H - pad.b + 16} textAnchor="middle" fontSize="11" fill="var(--muted)">$0</text>
        </g>
      )}
      <text x={(W + pad.l) / 2} y={H - 8} textAnchor="middle" fontSize="12" fill="var(--muted)">Cost per resolved task (log scale)</text>
      <text x={14} y={H / 2} textAnchor="middle" fontSize="12" fill="var(--muted)" transform={`rotate(-90 14 ${H / 2})`}>Evaluation score</text>
      {[...free, ...pts].map((p) => {
        const cx = x(p.costPerSuccess!);
        const l = label(cx);
        return (
          <g key={p.agentId}>
            <circle cx={cx} cy={y(p.evaluationScore)} r={7} fill={p.costPerSuccess === 0 ? "var(--muted)" : "var(--accent)"} opacity={0.85} />
            <text x={l.x} y={y(p.evaluationScore) + 4} textAnchor={l.anchor} fontSize="12" fill="var(--ink)">{p.agentId}</text>
          </g>
        );
      })}
    </svg>
  );
}
