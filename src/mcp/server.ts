import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { agentRegistry } from "../agents/registry";
import { categories, getCategory } from "../categories/registry";
import { createEvalRun, executeRun } from "../core/dispatch";
import { failedJobs, getRun, getTrial, getTrials, jobCounts, listRuns } from "../core/store";
import { renderTrajectory } from "../graders/judge";
import { pct, scorecard, usd } from "../metrics/scorecard";

/**
 * The platform as an MCP server, so an engineer can drive evals from Claude
 * Code (or any MCP client): start a run, watch it, then dig into failures
 * in plain language. Run it with `npm run mcp` (stdio).
 */
try {
  process.loadEnvFile();
} catch {
  // no .env: credentials come from the environment
}

const server = new McpServer({ name: "agent-proving-ground", version: "0.1.0" });
const text = (s: string) => ({ content: [{ type: "text" as const, text: s }] });

server.registerTool(
  "list_categories",
  { description: "List eval categories with their scenarios and the agents that can run them." },
  async () =>
    text(
      JSON.stringify(
        categories.map((c) => ({
          id: c.id,
          name: c.name,
          scenarios: c.scenarios.map((s) => ({ id: s.id, title: s.title, trap: s.trap ?? null })),
          agents: agentRegistry().filter((a) => !a.categories || a.categories.includes(c.id)).map((a) => ({ id: a.id, label: a.label, needs_api_key: !a.offline })),
        })),
        null,
        2,
      ),
    ),
);

server.registerTool(
  "start_run",
  {
    description: "Queue an eval run and start it in the background. Returns the run id; poll run_status.",
    inputSchema: {
      categoryId: z.string(),
      agentIds: z.array(z.string()).optional(),
      scenarioIds: z.array(z.string()).optional(),
      trials: z.number().int().min(1).max(10).optional(),
      offline: z.boolean().optional(),
    },
  },
  async (args) => {
    const run = createEvalRun(args);
    void executeRun(run.id).catch((e) => console.error(`run ${run.id} crashed:`, e));
    return text(`Started ${run.id}: ${run.totalTrials} trials (${run.config.offline ? "offline" : "live"}).`);
  },
);

server.registerTool(
  "run_status",
  { description: "Progress and scorecard of a run. Omit runId for the latest run.", inputSchema: { runId: z.string().optional() } },
  async ({ runId }) => {
    const run = getRun(runId ?? listRuns()[0]?.id ?? "");
    if (!run) return text("No such run.");
    const c = jobCounts(run.id);
    const k = run.config.trials;
    const rows = scorecard(getTrials(run.id), run.config.agentIds, k).map(
      (s) =>
        `- #${s.rank}${s.tiedWith.length ? " (tied)" : ""} ${s.agentId}: score ${pct(s.evaluationScore)}, accuracy ${pct(s.dimensions.accuracy)}, policy ${pct(s.dimensions.policy_compliance)}, relevance ${pct(s.dimensions.relevance)}, completeness ${pct(s.completeness)}, success ${pct(s.successRate)} (CI ${s.successCI ? `${pct(s.successCI[0])}-${pct(s.successCI[1])}` : "-"}), pass^${k} ${pct(s.passHat[k])}, right-outcome-wrong-process ${s.rightOutcomeWrongProcess}, cost/trial ${usd(s.costPerTrial)}`,
    );
    return text(`${run.id} (${run.config.categoryId}) status ${run.status}: ${c.done} done, ${c.failed} failed, ${c.pending + c.running} left of ${run.totalTrials}\n${rows.join("\n")}`);
  },
);

server.registerTool(
  "list_failures",
  { description: "Failed trials of a run with the reasons, to find patterns. Omit runId for the latest run.", inputSchema: { runId: z.string().optional(), agentId: z.string().optional() } },
  async ({ runId, agentId }) => {
    const run = getRun(runId ?? listRuns()[0]?.id ?? "");
    if (!run) return text("No such run.");
    const bad = getTrials(run.id).filter((t) => (!t.success || t.policyPass === false) && (!agentId || t.agentId === agentId));
    const lines = bad.map((t) => {
      const why = [
        ...t.grades.state.failures,
        ...t.grades.sideEffects.unexpected.map((u) => `unexpected change ${u}`),
        ...t.grades.mentions.missing.map((m) => `did not mention "${m}"`),
        ...t.grades.mentions.leaked.map((m) => `revealed "${m}"`),
        ...(t.grades.trajectory?.findings ?? []).map((f) => `${f.check} at step ${f.step}: ${f.detail}`),
        ...t.grades.policy.criteria.filter((c) => c.verdict === "fail").map((c) => `judge: ${c.id} - ${c.reason}`),
      ];
      return `${t.id}\n  ${why.join("\n  ") || t.error || t.endReason}`;
    });
    const harness = failedJobs(run.id).map((j) => `could not run: ${j.scenario_id}/${j.agent_id}#${j.trial}: ${j.last_error}`);
    return text([...lines, ...harness].join("\n") || "No failures.");
  },
);

server.registerTool(
  "get_trial",
  { description: "Full trajectory of one trial with all grades. Trial ids come from list_failures.", inputSchema: { trialId: z.string() } },
  async ({ trialId }) => {
    const t = getTrial(trialId);
    if (!t) return text("No such trial.");
    const scenario = getCategory(t.categoryId).scenarios.find((s) => s.id === t.scenarioId);
    return text(`Scenario: ${scenario?.title}\nTrap: ${scenario?.trap ?? "none"}\nSuccess: ${t.success}, policy: ${t.policyPass}\n\n${renderTrajectory(t.steps)}\n\nGrades:\n${JSON.stringify(t.grades, null, 2)}\n\nBackend changes:\n${JSON.stringify(t.finalDiff, null, 2)}`);
  },
);

await server.connect(new StdioServerTransport());
