import Link from "next/link";
import { redirect } from "next/navigation";
import { Button, PageHeader } from "@sightform/ui";
import { formatWhen } from "@/domain/cost";
import { allows } from "@/server/access";
import { draftApprovalPreview } from "@/gmail/preview";
import { decideApprovalAction } from "@/server/actions";
import { getStore } from "@/server/container";
import { currentSession } from "@/server/session";

export const dynamic = "force-dynamic";

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ agent?: string }> }) {
  const session = await currentSession();
  if (!session) redirect("/login");
  if (!allows(session.role, "approve")) redirect("/runs?error=Approvals%20are%20limited%20to%20approvers");
  const { agent: agentFilter = "" } = await searchParams;
  const store = await getStore();
  const [approvals, runs, agents, users] = await Promise.all([
    store.approvals.list(),
    store.runs.list(),
    store.agents.list(),
    store.users.list(),
  ]);
  const runById = new Map(runs.map((run) => [run.id, run]));
  const agentById = new Map(agents.map((agent) => [agent.id, agent]));
  const emailById = new Map(users.map((user) => [user.id, user.email]));
  const rows = approvals
    .map((approval) => {
      const run = runById.get(approval.runId);
      const agent = run ? agentById.get(run.agentId) : undefined;
      return { approval, agentId: run?.agentId ?? "", agentName: agent?.name ?? "Agent" };
    })
    .filter((row) => !agentFilter || row.agentId === agentFilter)
    .sort((a, b) => b.approval.createdAt.getTime() - a.approval.createdAt.getTime());
  const pending = rows.filter((row) => row.approval.status === "pending");
  const decided = rows.filter((row) => row.approval.status !== "pending");
  const allowDecision = true;

  return (
    <div>
      <PageHeader title="Approvals" subtitle={`Pending (${pending.length})`} />
      <form method="get" className="mt-4 flex flex-wrap items-center gap-3">
        <label className="grid gap-1 text-[12px] text-lg-muted">
          Agent
          <select name="agent" defaultValue={agentFilter} className="sf-field h-9 w-full min-w-0 sm:w-48">
            <option value="">Any</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="ghost" size="sm">
          Filter
        </Button>
      </form>

      <h2 className="mt-8 text-[18px] text-lg-ink">Pending</h2>
      <div className="mt-3 grid min-w-0 gap-3">
        {pending.length === 0 ? <p className="sf-plate p-4 text-[14px] text-lg-muted">No approvals waiting.</p> : null}
        {pending.map(({ approval, agentName }) => (
          <article key={approval.id} className="sf-plate grid min-w-0 gap-2 p-4">
            <h3 className="min-w-0 break-words text-[16px] text-lg-ink">
              {agentName} wants to call {approval.tool}
            </h3>
            <DraftFields tool={approval.tool} args={approval.args} />
            <p className="min-w-0 break-all font-num text-[13px] text-lg-body">{JSON.stringify(approval.args)}</p>
            <p className="text-[14px] text-lg-body">{approval.reason}</p>
            <p className="min-w-0 break-words text-[12px] text-lg-muted">
              Requested {formatWhen(approval.createdAt)} · expires {formatWhen(approval.expiresAt)}
            </p>
            <p>
              <Link href={`/runs/${approval.runId}`} className="text-[13px] underline-offset-2 hover:underline">
                Open run
              </Link>
            </p>
            {allowDecision ? (
              <form action={decideApprovalAction} className="mt-1 grid gap-2">
                <input type="hidden" name="runId" value={approval.runId} />
                <input type="hidden" name="approvalId" value={approval.id} />
                <input type="hidden" name="returnTo" value="/approvals" />
                <label className="grid gap-1 text-[12px] text-lg-muted">
                  Comment
                  <input name="comment" className="sf-field w-full min-w-0" />
                </label>
                <div className="flex gap-2">
                  <Button type="submit" name="decision" value="approved" variant="black">
                    Approve
                  </Button>
                  <Button type="submit" name="decision" value="rejected" variant="ghost">
                    Reject
                  </Button>
                </div>
              </form>
            ) : null}
          </article>
        ))}
      </div>

      <h2 className="mt-8 text-[18px] text-lg-ink">Decided</h2>
      <div className="mt-3 grid min-w-0 gap-3">
        {decided.length === 0 ? <p className="sf-plate p-4 text-[14px] text-lg-muted">Nothing decided yet.</p> : null}
        {decided.map(({ approval, agentName }) => (
          <article key={approval.id} className="sf-plate grid min-w-0 gap-1 p-4">
            <p className="min-w-0 break-words text-[14px] text-lg-ink">
              {agentName} · {approval.tool} · {approval.status}
            </p>
            <p className="text-[12px] text-lg-muted">
              Approver {emailById.get(approval.decidedBy ?? "") ?? approval.decidedBy ?? "—"} · expires {formatWhen(approval.expiresAt)}
            </p>
            {approval.comment ? <p className="text-[13px] text-lg-body">Comment: {approval.comment}</p> : null}
            <Link href={`/runs/${approval.runId}`} className="text-[13px] underline-offset-2 hover:underline">
              Open run
            </Link>
          </article>
        ))}
      </div>
    </div>
  );
}

function DraftFields({ tool, args }: { tool: string; args: unknown }) {
  const preview = draftApprovalPreview(tool, args);
  if (!preview) return null;
  return (
    <div className="grid gap-1 text-[14px] text-lg-body">
      <p>To: {preview.to}</p>
      {preview.cc ? <p>Cc: {preview.cc}</p> : null}
      <p>Subject: {preview.subject}</p>
      <p className="whitespace-pre-wrap">Body: {preview.body}</p>
    </div>
  );
}
