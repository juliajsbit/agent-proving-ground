import defaults from "../../flags.json";

/**
 * Feature flags. Defaults live in flags.json (reviewed like code), an env var
 * FLAG_<NAME>=1|0 overrides one for a run. Every run stores the values it used,
 * so a result can always be traced to the exact grading logic behind it.
 *
 * judge_v2            - new judge prompt: quote the evidence step first, then decide.
 * judge_self_check    - judge trial #1 of every (scenario, agent) twice to measure judge consistency.
 * strict_side_effects - any state change outside the expected ones fails the trial.
 */
export type FlagName = keyof typeof defaults;

export function resolveFlags(overrides: Partial<Record<FlagName, boolean>> = {}): Record<FlagName, boolean> {
  const out = { ...defaults } as Record<FlagName, boolean>;
  for (const name of Object.keys(defaults) as FlagName[]) {
    const env = process.env[`FLAG_${name.toUpperCase()}`];
    if (env === "1" || env === "true") out[name] = true;
    if (env === "0" || env === "false") out[name] = false;
    if (overrides[name] !== undefined) out[name] = overrides[name]!;
  }
  return out;
}
