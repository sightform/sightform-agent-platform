import Link from "next/link";
import { redirect } from "next/navigation";
import { Button, PageHeader } from "@sightform/ui";
import { allows } from "@/server/access";
import { currentSession } from "@/server/session";
import { formatUsd, formatWhen } from "@/domain/cost";
import type { Run } from "@/domain/types";
import { SearchField } from "@sightform/ui";
import { getStore } from "@/server/container";

export const dynamic = "force-dynamic";

export default async function AgentsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; error?: string }> }) {
  const { q = "", status = "", error } = await searchParams;
  const session = await currentSession();
  if (!session) redirect("/login");
  if (!allows(session.role, "readAgents")) redirect("/runs?error=Agents%20are%20not%20available%20for%20this%20role");
  const canCreate = allows(session.role, "writeAgents");
  const store = await getStore();
  const [org, agents, runs, pending] = await Promise.all([store.org.get(), store.agents.list(), store.runs.list(), store.approvals.pending()]);
  const query = q.trim().toLowerCase();
  const shown = agents.filter((agent) => {
    if (status && agent.status !== status) return false;
    if (!query) return true;
    return agent.name.toLowerCase().includes(query) || agent.instructions.toLowerCase().includes(query);
  });
  const scored = runs.filter((run) => !run.isTest);
  const latest = new Map<string, Run>();
  for (const run of scored) if (!latest.has(run.agentId)) latest.set(run.agentId, run);
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const weekCost = (agentId: string) =>
    scored.filter((run) => run.agentId === agentId && run.startedAt.getTime() >= weekAgo).reduce((sum, run) => sum + run.costUsd, 0);

  return (
    <div>
      <PageHeader
        title="Agents"
        subtitle="Every agent on this install."
        actions={
          canCreate ? (
            <Button asChild variant="black" size="sm">
              <Link href="/agents/new">New agent</Link>
            </Button>
          ) : null
        }
      />
      {error ? <p className="sf-plate mt-4 px-4 py-3 text-[13px]">{error}</p> : null}
      <div className="sf-plate mt-6 grid gap-4 p-4 sm:grid-cols-3">
        <Metric label="Runs today" value={String(await store.runs.countToday())} />
        <Metric label="Spend today" value={formatUsd(await store.runs.spendToday())} />
        <Metric label="Daily cap" value={formatUsd(org?.dailyCapUsd ?? 0)} />
      </div>
      <p className="mt-3 text-[13px]">
        <Link href="/approvals" className="underline-offset-2 hover:underline">
          Pending approvals ({pending.length})
        </Link>
      </p>
      <form method="get" className="mt-4 flex flex-wrap items-center gap-3">
        <SearchField label="Search agents" name="q" placeholder="Search agents" defaultValue={q} className="w-full max-w-sm" />
        <label className="grid gap-1 text-[12px] text-lg-muted">
          Status
          <select name="status" defaultValue={status} className="sf-field h-9 w-36">
            <option value="">Any</option>
            <option value="active">Active</option>
            <option value="paused">Paused</option>
            <option value="draft">Draft</option>
          </select>
        </label>
        <Button type="submit" variant="raised" size="sm">
          Filter
        </Button>
      </form>

      {agents.length === 0 ? (
        <div className="sf-plate mt-6 grid min-h-48 place-items-center p-8 text-center">
          <div>
            <p className="text-[16px] text-lg-ink">No agents yet.</p>
            <p className="mt-1 text-[13px] text-lg-muted">Create one, then run it by hand.</p>
            {canCreate ? (
              <Button asChild variant="ghost" size="sm" className="mt-4">
                <Link href="/agents/new">New agent</Link>
              </Button>
            ) : null}
          </div>
        </div>
      ) : shown.length === 0 ? (
        <p className="sf-plate mt-6 p-6 text-[14px] text-lg-muted">No agents match that filter.</p>
      ) : (
        <>
          <ul className="mt-4 grid gap-3 md:hidden">
            {shown.map((agent) => {
              const last = latest.get(agent.id);
              return (
                <li key={agent.id} className="sf-plate p-4">
                  <Link href={`/agents/${agent.id}`} className="text-[16px] text-lg-ink">
                    {agent.name}
                  </Link>
                  <p className="mt-1 text-[12px] text-lg-muted">
                    {agent.status} · {agent.triggers.map((trigger) => trigger.kind).join(", ")} · {health(last)}
                  </p>
                  <p className="mt-1 font-num text-[12px] text-lg-ink">7-day {formatUsd(weekCost(agent.id))}</p>
                </li>
              );
            })}
          </ul>
          <div className="sf-plate mt-4 hidden overflow-x-auto md:block">
            <table className="w-full min-w-[720px] text-left text-[14px]">
              <thead className="text-[12px] text-lg-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Name</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Trigger</th>
                  <th className="px-4 py-3 font-medium">Last run</th>
                  <th className="px-4 py-3 font-medium">7-day cost</th>
                  <th className="px-4 py-3 font-medium">Health</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((agent) => {
                  const last = latest.get(agent.id);
                  return (
                    <tr key={agent.id} className="border-t border-lg-hairline">
                      <td className="px-4 py-3">
                        <Link href={`/agents/${agent.id}`} className="text-lg-ink">
                          {agent.name}
                        </Link>
                      </td>
                      <td className="px-4 py-3">{agent.status}</td>
                      <td className="px-4 py-3">{agent.triggers.map((trigger) => trigger.kind).join(", ")}</td>
                      <td className="px-4 py-3">{last ? formatWhen(last.startedAt) : "—"}</td>
                      <td className="px-4 py-3 font-num">{formatUsd(weekCost(agent.id))}</td>
                      <td className="px-4 py-3">{health(last)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[12px] text-lg-muted">{label}</p>
      <p className="mt-1 font-num text-[22px] text-lg-ink">{value}</p>
    </div>
  );
}

function health(run: Run | undefined): string {
  if (!run) return "—";
  if (run.status === "succeeded") return "ok";
  if (run.status === "failed" || run.status === "budget_exceeded") return "failing";
  if (run.status === "outcome_unknown") return "needs attention";
  if (run.status === "waiting_approval") return "waiting";
  return run.status;
}
