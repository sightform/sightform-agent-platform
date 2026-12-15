import { getStore } from "@/server/container";
import { currentSession } from "@/server/session";
import { toRunView } from "@/server/view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await currentSession();
  if (!session) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const store = await getStore();
  const run = await store.runs.get(id);
  if (!run) return Response.json({ error: "Not found" }, { status: 404 });
  const [steps, agent, approvals, org] = await Promise.all([
    store.runs.steps(id),
    store.agents.get(run.agentId),
    store.approvals.forRun(id),
    store.org.get(),
  ]);
  return Response.json(toRunView(run, steps, agent?.name ?? "Agent", approvals, org?.otlpEndpoint));
}
