import Link from "next/link";
import { agentRegistry } from "@/src/agents/registry";
import { categories } from "@/src/categories/registry";
import { hasCredentials } from "@/src/core/llm";
import { jobCounts, listRuns } from "@/src/core/store";
import { NewRunForm } from "./components/NewRunForm";

export const dynamic = "force-dynamic";

export default function Home() {
  const runs = listRuns();
  const agents = agentRegistry().map((a) => ({ id: a.id, label: a.label, offline: a.offline }));
  return (
    <>
      <h1>Eval runs</h1>
      <p className="sub">Each run puts agents through every scenario several times with a simulated customer, then grades the end state, the trajectory and the cost.</p>

      <div className="panel">
        <NewRunForm categories={categories.map((c) => ({ id: c.id, name: c.name, scenarios: c.scenarios.length }))} agents={agents} live={hasCredentials()} />
      </div>

      <h2>History</h2>
      {runs.length === 0 ? (
        <p className="muted">No runs yet. Start one above or with <span className="mono">npm run eval</span>.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Run</th>
              <th>Category</th>
              <th>Agents</th>
              <th className="num">Trials</th>
              <th>Mode</th>
              <th>Flags</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => {
              const c = jobCounts(r.id);
              return (
                <tr key={r.id}>
                  <td>
                    <Link href={`/runs/${r.id}`} className="mono">{r.id}</Link>
                    <div className="muted">{new Date(r.createdAt).toLocaleString()}</div>
                  </td>
                  <td>{r.config.categoryId}</td>
                  <td>{r.config.agentIds.join(", ")}</td>
                  <td className="num">{c.done}/{r.totalTrials}</td>
                  <td>{r.config.offline ? "offline" : "live"}</td>
                  <td className="mono">{Object.entries(r.flags).filter(([, v]) => v).map(([k]) => k).join(" ") || "-"}</td>
                  <td>
                    <span className={`badge ${r.status === "done" ? "pass" : r.status === "failed" ? "fail" : "warn"}`}>{r.status}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </>
  );
}
