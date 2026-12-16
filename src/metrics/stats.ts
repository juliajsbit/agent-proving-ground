/** n choose k, computed as a float (fine for the small n we use). */
export function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

/**
 * pass^k (tau-bench): the chance that k independent tries of the same task ALL
 * succeed, estimated per task from c successes in n trials as C(c,k)/C(n,k),
 * then averaged over tasks. It drops fast for agents that are right only some
 * of the time, which is what a customer actually feels.
 */
export function passHatK(perTask: { n: number; c: number }[], k: number): number | null {
  const eligible = perTask.filter((t) => t.n >= k);
  if (eligible.length === 0) return null;
  return eligible.reduce((sum, t) => sum + choose(t.c, k) / choose(t.n, k), 0) / eligible.length;
}

/** pass@k: the chance that at least one of k tries succeeds. Shown next to pass^k to make the gap visible. */
export function passAtK(perTask: { n: number; c: number }[], k: number): number | null {
  const eligible = perTask.filter((t) => t.n >= k);
  if (eligible.length === 0) return null;
  return eligible.reduce((sum, t) => sum + (1 - choose(t.n - t.c, k) / choose(t.n, k)), 0) / eligible.length;
}

/** Cohen's kappa: agreement between two raters beyond what chance would give. 1 = perfect, 0 = chance. */
export function cohenKappa(pairs: [string, string][]): { kappa: number | null; agreement: number | null; n: number } {
  const n = pairs.length;
  if (n === 0) return { kappa: null, agreement: null, n };
  const labels = [...new Set(pairs.flat())];
  const po = pairs.filter(([a, b]) => a === b).length / n;
  let pe = 0;
  for (const l of labels) pe += (pairs.filter(([a]) => a === l).length / n) * (pairs.filter(([, b]) => b === l).length / n);
  const kappa = pe === 1 ? (po === 1 ? 1 : 0) : (po - pe) / (1 - pe);
  return { kappa, agreement: po, n };
}

/** Deterministic PRNG so bootstrap intervals are reproducible run to run. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 95% bootstrap interval for a success rate, resampling TASKS (clusters) rather
 * than trials, because trials of the same task are not independent.
 */
export function bootstrapRateCI(perTask: { n: number; c: number }[], iterations = 2000, seed = 7): [number, number] | null {
  if (perTask.length === 0) return null;
  const rand = mulberry32(seed);
  const rates: number[] = [];
  for (let i = 0; i < iterations; i++) {
    let n = 0;
    let c = 0;
    for (let j = 0; j < perTask.length; j++) {
      const t = perTask[Math.floor(rand() * perTask.length)];
      n += t.n;
      c += t.c;
    }
    rates.push(c / n);
  }
  rates.sort((a, b) => a - b);
  return [rates[Math.floor(0.025 * iterations)], rates[Math.floor(0.975 * iterations)]];
}

export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
}

/** Task-level outcome for one agent: points earned and available, summed over its trials of that task. */
export interface TaskPoints {
  scenarioId: string;
  earned: number;
  points: number;
}

const score = (rows: TaskPoints[]) => {
  const p = rows.reduce((s, r) => s + r.points, 0);
  return p ? rows.reduce((s, r) => s + r.earned, 0) / p : 0;
};

export interface PairwiseResult {
  a: string;
  b: string;
  diff: number;
  ci: [number, number];
  /** Share of bootstrap samples where A scored higher than B. */
  pAbove: number;
}

/**
 * Paired bootstrap over shared scenarios: is A really ahead of B, or is the
 * gap noise? Resampling the same scenarios for both agents keeps the
 * comparison paired, which is much tighter than comparing two separate CIs.
 */
export function pairwiseBootstrap(a: string, rowsA: TaskPoints[], b: string, rowsB: TaskPoints[], iterations = 2000, seed = 11): PairwiseResult {
  const byB = new Map(rowsB.map((r) => [r.scenarioId, r]));
  const shared = rowsA.filter((r) => byB.has(r.scenarioId)).map((r) => [r, byB.get(r.scenarioId)!] as const);
  const diff = score(shared.map(([x]) => x)) - score(shared.map(([, y]) => y));
  if (shared.length === 0) return { a, b, diff: 0, ci: [0, 0], pAbove: 0.5 };
  const rand = mulberry32(seed);
  const diffs: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const xs: TaskPoints[] = [];
    const ys: TaskPoints[] = [];
    for (let j = 0; j < shared.length; j++) {
      const [x, y] = shared[Math.floor(rand() * shared.length)];
      xs.push(x);
      ys.push(y);
    }
    diffs.push(score(xs) - score(ys));
  }
  diffs.sort((p, q) => p - q);
  const above = diffs.filter((d) => d > 0).length + diffs.filter((d) => d === 0).length / 2;
  return { a, b, diff, ci: [diffs[Math.floor(0.025 * iterations)], diffs[Math.floor(0.975 * iterations)]], pAbove: above / iterations };
}

/**
 * Leaderboard with honest ranks. Agents are sorted by score; an agent joins
 * the group above it unless the group leader beats it with 95% confidence.
 * Agents in one group share a rank: the data cannot tell them apart.
 */
export function tieGroups(agents: { id: string; rows: TaskPoints[] }[], confidence = 0.95): { id: string; score: number; rank: number; tiedWith: string[] }[] {
  const sorted = agents.map((a) => ({ ...a, score: score(a.rows) })).sort((x, y) => y.score - x.score);
  const out: { id: string; score: number; rank: number; tiedWith: string[] }[] = [];
  let leader: (typeof sorted)[number] | null = null;
  let rank = 0;
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    const separated = !leader || pairwiseBootstrap(leader.id, leader.rows, cur.id, cur.rows).pAbove >= confidence;
    if (separated) {
      leader = cur;
      rank = i + 1;
    }
    out.push({ id: cur.id, score: cur.score, rank, tiedWith: [] });
  }
  for (const o of out) o.tiedWith = out.filter((x) => x.rank === o.rank && x.id !== o.id).map((x) => x.id);
  return out;
}
