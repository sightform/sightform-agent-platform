import Link from "next/link";
import { PageHeader } from "@sightform/ui";
import { formatUsd, formatWhen } from "@/domain/cost";
import { getStore } from "@/server/container";

export const dynamic = "force-dynamic";

export default async function RunsPage() {
  const store = await getStore();
  const [runs, agents] = await Promise.all([store.runs.list(), store.agents.list()]);
  const names = new Map(agents.map((agent) => [agent.id, agent.name]));

  return (
    <div>
      <PageHeader title="Runs" subtitle="Every manual run on this install." />
      {runs.length === 0 ? (
        <p className="sf-plate mt-6 p-8 text-center text-[14px] text-lg-muted">No runs yet. Open an agent and press Run.</p>
      ) : (
        <div className="sf-plate mt-6 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-[14px]">
            <thead className="text-[12px] text-lg-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Agent</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Trigger</th>
                <th className="px-4 py-3 font-medium">Started</th>
                <th className="px-4 py-3 font-medium">Cost</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr key={run.id} className="border-t border-lg-hairline">
                  <td className="px-4 py-3">
                    <Link href={`/runs/${run.id}`} className="text-lg-ink">
                      {names.get(run.agentId) ?? "Agent"}
                    </Link>
                  </td>
                  <td className="px-4 py-3">
                    {run.status.replaceAll("_", " ")}
                    {run.isTest ? " · Test" : ""}
                  </td>
                  <td className="px-4 py-3">{run.trigger}</td>
                  <td className="px-4 py-3">{formatWhen(run.startedAt)}</td>
                  <td className="px-4 py-3 font-num">{formatUsd(run.costUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
