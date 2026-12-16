import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { RunConfig, RunRecord, TrialResult } from "./types";

/**
 * SQLite store: runs, a durable job queue and trial results. One file, no
 * server to set up. Jobs survive a crash, so a run can resume where it stopped.
 * The same schema moves to Postgres when several workers need to share it.
 */
export interface Job {
  id: number;
  run_id: string;
  scenario_id: string;
  agent_id: string;
  trial: number;
  status: "pending" | "running" | "done" | "failed";
  attempts: number;
  last_error: string | null;
}

export interface Label {
  trial_id: string;
  criterion_id: string;
  verdict: "pass" | "fail" | "n/a";
  note: string | null;
}

let db: DatabaseSync | null = null;

export function getDb(file = process.env.APG_DB ?? path.join(process.cwd(), "data", "proving-ground.db")): DatabaseSync {
  if (db) return db;
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY, created_at TEXT NOT NULL, status TEXT NOT NULL,
      config TEXT NOT NULL, flags TEXT NOT NULL, models TEXT NOT NULL, benchmark TEXT NOT NULL DEFAULT '{}',
      total_trials INTEGER NOT NULL, error TEXT
    );
    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, scenario_id TEXT NOT NULL,
      agent_id TEXT NOT NULL, trial INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, updated_at TEXT,
      UNIQUE (run_id, scenario_id, agent_id, trial)
    );
    CREATE TABLE IF NOT EXISTS trials (
      id TEXT PRIMARY KEY, run_id TEXT NOT NULL, scenario_id TEXT NOT NULL, agent_id TEXT NOT NULL,
      trial INTEGER NOT NULL, success INTEGER NOT NULL, policy_pass INTEGER, cost_usd REAL NOT NULL,
      duration_ms INTEGER NOT NULL, data TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS trials_run ON trials (run_id);
    CREATE TABLE IF NOT EXISTS vendor_flags (
      trial_id TEXT PRIMARY KEY, run_id TEXT NOT NULL, agent_id TEXT NOT NULL, scenario_id TEXT NOT NULL,
      note TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', rerun_id TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS labels (
      trial_id TEXT NOT NULL, criterion_id TEXT NOT NULL, verdict TEXT NOT NULL, note TEXT,
      created_at TEXT NOT NULL, PRIMARY KEY (trial_id, criterion_id)
    );
  `);
  return db;
}

export function resetDbForTests() {
  db?.close();
  db = null;
}

const now = () => new Date().toISOString();

export function createRun(run: RunRecord, jobs: Omit<Job, "id" | "status" | "attempts" | "last_error" | "run_id">[]) {
  const d = getDb();
  d.exec("BEGIN");
  try {
    d.prepare("INSERT INTO runs (id, created_at, status, config, flags, models, benchmark, total_trials) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
      run.id, run.createdAt, run.status, JSON.stringify(run.config), JSON.stringify(run.flags), JSON.stringify(run.models), JSON.stringify(run.benchmark), run.totalTrials,
    );
    const ins = d.prepare("INSERT INTO jobs (run_id, scenario_id, agent_id, trial, updated_at) VALUES (?, ?, ?, ?, ?)");
    for (const j of jobs) ins.run(run.id, j.scenario_id, j.agent_id, j.trial, now());
    d.exec("COMMIT");
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
}

/** Atomically takes the next pending job. Safe because node:sqlite calls are synchronous. */
export function claimJob(runId: string): Job | null {
  const row = getDb()
    .prepare(
      `UPDATE jobs SET status = 'running', attempts = attempts + 1, updated_at = ?
       WHERE id = (SELECT id FROM jobs WHERE run_id = ? AND status = 'pending' ORDER BY id LIMIT 1)
       RETURNING *`,
    )
    .get(now(), runId);
  return (row as unknown as Job) ?? null;
}

export function completeJob(jobId: number, trial: TrialResult) {
  const d = getDb();
  d.exec("BEGIN");
  try {
    d.prepare("INSERT OR REPLACE INTO trials (id, run_id, scenario_id, agent_id, trial, success, policy_pass, cost_usd, duration_ms, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      trial.id, trial.runId, trial.scenarioId, trial.agentId, trial.trial, trial.success ? 1 : 0,
      trial.policyPass === null ? null : trial.policyPass ? 1 : 0,
      trial.usage.agent.costUsd, trial.durationMs, JSON.stringify(trial),
    );
    d.prepare("UPDATE jobs SET status = 'done', updated_at = ? WHERE id = ?").run(now(), jobId);
    d.exec("COMMIT");
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
}

export function failJob(job: Job, error: string, maxAttempts: number) {
  const status = job.attempts >= maxAttempts ? "failed" : "pending";
  getDb().prepare("UPDATE jobs SET status = ?, last_error = ?, updated_at = ? WHERE id = ?").run(status, error.slice(0, 2000), now(), job.id);
  return status;
}

/** Crash recovery: jobs left "running" by a dead worker go back to the queue. */
export function requeueStale(runId: string): number {
  const r = getDb().prepare("UPDATE jobs SET status = 'pending', updated_at = ? WHERE run_id = ? AND status = 'running'").run(now(), runId);
  return Number(r.changes);
}

export function setRunStatus(runId: string, status: RunRecord["status"], error?: string) {
  getDb().prepare("UPDATE runs SET status = ?, error = ? WHERE id = ?").run(status, error ?? null, runId);
}

function toRun(row: Record<string, unknown>): RunRecord {
  return {
    id: String(row.id),
    createdAt: String(row.created_at),
    status: row.status as RunRecord["status"],
    config: JSON.parse(String(row.config)) as RunConfig,
    flags: JSON.parse(String(row.flags)),
    models: JSON.parse(String(row.models)),
    benchmark: JSON.parse(String(row.benchmark ?? "{}")),
    totalTrials: Number(row.total_trials),
    error: (row.error as string | null) ?? undefined,
  };
}

export function listRuns(): RunRecord[] {
  return getDb().prepare("SELECT * FROM runs ORDER BY created_at DESC").all().map((r) => toRun(r as Record<string, unknown>));
}

export function getRun(id: string): RunRecord | null {
  const row = getDb().prepare("SELECT * FROM runs WHERE id = ?").get(id);
  return row ? toRun(row as Record<string, unknown>) : null;
}

export function jobCounts(runId: string): Record<Job["status"], number> {
  const out = { pending: 0, running: 0, done: 0, failed: 0 };
  for (const r of getDb().prepare("SELECT status, COUNT(*) n FROM jobs WHERE run_id = ? GROUP BY status").all(runId) as { status: Job["status"]; n: number }[]) out[r.status] = Number(r.n);
  return out;
}

export function failedJobs(runId: string): Job[] {
  return getDb().prepare("SELECT * FROM jobs WHERE run_id = ? AND status = 'failed'").all(runId) as unknown as Job[];
}

export function getTrials(runId: string): TrialResult[] {
  return getDb().prepare("SELECT data FROM trials WHERE run_id = ? ORDER BY scenario_id, agent_id, trial").all(runId).map((r) => JSON.parse(String((r as { data: string }).data)));
}

export function getTrial(id: string): TrialResult | null {
  const row = getDb().prepare("SELECT data FROM trials WHERE id = ?").get(id) as { data: string } | undefined;
  return row ? JSON.parse(row.data) : null;
}

export function saveLabel(l: Label) {
  getDb().prepare("INSERT OR REPLACE INTO labels (trial_id, criterion_id, verdict, note, created_at) VALUES (?, ?, ?, ?, ?)").run(l.trial_id, l.criterion_id, l.verdict, l.note, now());
}

export function getLabels(): Label[] {
  return getDb().prepare("SELECT trial_id, criterion_id, verdict, note FROM labels").all() as unknown as Label[];
}

/** A vendor says a failure came from setup (wrong config, missing knowledge), not the agent. G2 re-runs those; scores are never edited. */
export interface VendorFlag {
  trial_id: string;
  run_id: string;
  agent_id: string;
  scenario_id: string;
  note: string;
  status: "open" | "rerun";
  rerun_id: string | null;
}

export function saveVendorFlag(f: Omit<VendorFlag, "status" | "rerun_id">) {
  getDb()
    .prepare("INSERT OR REPLACE INTO vendor_flags (trial_id, run_id, agent_id, scenario_id, note, status, created_at) VALUES (?, ?, ?, ?, ?, 'open', ?)")
    .run(f.trial_id, f.run_id, f.agent_id, f.scenario_id, f.note, now());
}

export function getVendorFlags(runId: string, agentId: string): VendorFlag[] {
  return getDb().prepare("SELECT trial_id, run_id, agent_id, scenario_id, note, status, rerun_id FROM vendor_flags WHERE run_id = ? AND agent_id = ?").all(runId, agentId) as unknown as VendorFlag[];
}

export function markFlagsRerun(runId: string, agentId: string, rerunId: string) {
  getDb().prepare("UPDATE vendor_flags SET status = 'rerun', rerun_id = ? WHERE run_id = ? AND agent_id = ? AND status = 'open'").run(rerunId, runId, agentId);
}
