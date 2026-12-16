import type { AgentUnderTest } from "../agents/contract";
import { agentRegistry, getAgent } from "../agents/registry";
import { createHash } from "node:crypto";
import { getCategory } from "../categories/registry";
import { JUDGE_VERSIONS } from "../graders/judge";
import { resolveFlags } from "./flags";
import { hasCredentials, MODELS } from "./llm";
import { runTrial } from "./runner";
import { claimJob, completeJob, createRun, failJob, getRun, jobCounts, requeueStale, setRunStatus } from "./store";
import type { RunConfig, RunRecord } from "./types";

const MAX_ATTEMPTS = 3;

export function newRunId(): string {
  const d = new Date();
  const stamp = d.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  return `run-${stamp}-${Math.random().toString(36).slice(2, 6)}`;
}

/** Validates a run request and queues one job per (scenario, agent, trial). */
export function createEvalRun(input: Partial<RunConfig> & { categoryId: string }): RunRecord {
  const category = getCategory(input.categoryId);
  const offline = input.offline ?? !hasCredentials();
  const supports = (a: AgentUnderTest) => !a.categories || a.categories.includes(category.id);
  const agentIds = input.agentIds?.length ? input.agentIds : agentRegistry().filter((a) => supports(a) && (!offline || a.offline)).map((a) => a.id);
  if (agentIds.length === 0) throw new Error(`No agent can run ${category.id}${offline ? " offline" : ""}.`);
  const agents = agentIds.map(getAgent);
  const unsupported = agents.filter((a) => !supports(a)).map((a) => a.id);
  if (unsupported.length) throw new Error(`${unsupported.join(", ")} cannot serve ${category.id}`);
  if (offline) {
    const online = agents.filter((a) => !a.offline).map((a) => a.id);
    if (online.length) throw new Error(`Offline mode can only run agents that need no model. Remove: ${online.join(", ")}`);
  }
  const scenarioIds = input.scenarioIds?.length ? input.scenarioIds : category.scenarios.map((s) => s.id);
  for (const id of scenarioIds) if (!category.scenarios.some((s) => s.id === id)) throw new Error(`Unknown scenario "${id}"`);
  const trials = Math.max(1, Math.min(input.trials ?? 3, 10));

  const config: RunConfig = { categoryId: category.id, agentIds, scenarioIds, trials, offline, concurrency: input.concurrency ?? 4 };
  const flags = resolveFlags();
  const models: Record<string, string> = offline ? {} : { ...MODELS };
  const judgeVersion = offline ? "none" : flags.judge_v2 ? JUDGE_VERSIONS.v2 : JUDGE_VERSIONS.v1;
  // Everything that changes how a trial is graded. Agents are compared only inside one key.
  const comparabilityKey = createHash("sha256")
    .update(JSON.stringify([category.version, judgeVersion, models.judge ?? null, models.userSim ?? null, offline, flags.strict_side_effects, [...scenarioIds].sort()]))
    .digest("hex")
    .slice(0, 12);
  const run: RunRecord = {
    id: newRunId(),
    createdAt: new Date().toISOString(),
    status: "running",
    config,
    flags,
    models,
    benchmark: { categoryVersion: category.version, judgeVersion, comparabilityKey },
    totalTrials: agentIds.length * scenarioIds.length * trials,
  };
  const jobs = scenarioIds.flatMap((scenario_id) => agentIds.flatMap((agent_id) => Array.from({ length: trials }, (_, i) => ({ scenario_id, agent_id, trial: i + 1 }))));
  createRun(run, jobs);
  return run;
}

export interface Progress {
  done: number;
  failed: number;
  total: number;
  last?: { scenarioId: string; agentId: string; trial: number; success: boolean };
}

/**
 * Worker pool over the durable queue. Each worker claims a job, runs it and
 * records the trial. Harness errors are retried up to MAX_ATTEMPTS. Calling it
 * again on the same run resumes: stale "running" jobs go back to the queue.
 */
export async function executeRun(runId: string, onProgress?: (p: Progress) => void): Promise<RunRecord> {
  const run = getRun(runId);
  if (!run) throw new Error(`No run ${runId}`);
  const category = getCategory(run.config.categoryId);
  requeueStale(runId);
  setRunStatus(runId, "running");

  const worker = async () => {
    for (let job = claimJob(runId); job; job = claimJob(runId)) {
      const scenario = category.scenarios.find((s) => s.id === job!.scenario_id)!;
      try {
        const trial = await runTrial(category, scenario, getAgent(job.agent_id), { runId, trial: job.trial, offline: run.config.offline, flags: run.flags });
        completeJob(job.id, trial);
        const c = jobCounts(runId);
        onProgress?.({ done: c.done, failed: c.failed, total: run.totalTrials, last: { scenarioId: scenario.id, agentId: job.agent_id, trial: job.trial, success: trial.success } });
      } catch (e) {
        failJob(job, (e as Error).message, MAX_ATTEMPTS);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, run.config.concurrency) }, worker));

  const c = jobCounts(runId);
  setRunStatus(runId, c.failed > 0 ? "failed" : "done", c.failed > 0 ? `${c.failed} trial(s) failed after ${MAX_ATTEMPTS} attempts` : undefined);
  return getRun(runId)!;
}
