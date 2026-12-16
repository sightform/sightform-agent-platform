import { notFound, redirect } from "next/navigation";
import { RunLive } from "@/components/run-live";
import { allows } from "@/server/access";
import { getStore } from "@/server/container";
import { currentSession } from "@/server/session";
import { toRunView } from "@/server/view";

export const dynamic = "force-dynamic";

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await currentSession();
  if (!session) redirect("/login");
  if (!allows(session.role, "readRuns")) redirect("/agents?error=Forbidden");
  const store = await getStore();
  const run = await store.runs.get(id);
  if (!run) notFound();
  const [steps, agent, approvals, org] = await Promise.all([
    store.runs.steps(id),
    store.agents.get(run.agentId),
    store.approvals.forRun(id),
    store.org.get(),
  ]);
  return <RunLive initial={toRunView(run, steps, agent?.name ?? "Agent", approvals, org?.otlpEndpoint)} canDecide={allows(session.role, "approve")} />;
}
