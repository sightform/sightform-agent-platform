import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@sightform/ui";
import { formatUsd } from "@/domain/cost";
import { redactText } from "@/gateway/redact";
import { RUN_STATUSES, formatAge, formatMs, formatRate, summarizeOps } from "@/ops/summary";
import { getStore } from "@/server/container";
import { currentSession } from "@/server/session";
import { checkModelHealth } from "@/seams/model";

export const dynamic = "force-dynamic";

export default async function OpsPage({ searchParams }: { searchParams: Promise<{ tests?: string }> }) {
  const session = await currentSession();
  if (!session) redirect("/login");
  if (session.role !== "owner") redirect("/agents?error=Ops%20is%20limited%20to%20the%20owner");
  const { tests } = await searchParams;
  const includeTests = tests === "1";
  const store = await getStore();
  const [runs, approvals, connectors] = await Promise.all([store.runs.list(), store.approvals.list(), store.connectors.list()]);
  const steps = (await Promise.all(runs.map((run) => store.runs.steps(run.id)))).flat();
  const windows = summarizeOps({ now: new Date(), runs, steps, approvals, connectors, includeTests });
  const health = await checkModelHealth();
  const healthError = health.error ? redactText(health.error) : "";

  return (
    <div>
      <PageHeader
        title="Ops"
        subtitle={includeTests ? "Runs, cost, and model health. Test runs are included." : "Runs, cost, and model health. Test runs are excluded."}
        actions={
          <Link href={includeTests ? "/ops" : "/ops?tests=1"} className="text-[13px] text-lg-ink underline-offset-2 hover:underline">
            {includeTests ? "Hide test runs" : "Include test runs"}
          </Link>
        }
      />
      <section className="sf-plate mt-6 p-5">
        <h2 className="text-[16px] text-lg-ink">Model</h2>
        <p className="mt-2 text-[14px] text-lg-body">
          {health.provider} · {health.ok ? "Reachable" : "Down"}
          {health.model ? ` · ${health.model}` : ""}
        </p>
        {healthError ? <p className="mt-2 text-[13px] text-lg-ink">{healthError}</p> : null}
        <p className="mt-2 text-[12px] text-lg-muted">The same probe as /api/health/model. The error rate in each window is failed model calls over runs that reached the model.</p>
      </section>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        {windows.map((window) => (
          <section key={window.label} className="sf-plate p-5">
            <h2 className="text-[16px] text-lg-ink">{window.label}</h2>
            <p className="mt-1 font-num text-[13px] text-lg-muted">{window.runs} runs</p>
            <ul className="mt-3 grid gap-1 text-[14px]">
              {RUN_STATUSES.map((status) => (
                <li key={status} className="flex justify-between gap-3">
                  <span className="text-lg-muted">{status.replaceAll("_", " ")}</span>
                  <span className="font-num text-lg-ink">{window.byStatus[status]}</span>
                </li>
              ))}
            </ul>
            <dl className="mt-4 grid gap-2 text-[14px]">
              <Row label="Failure rate" value={formatRate(window.failureRate)} />
              <Row label="p50 latency" value={formatMs(window.p50Ms)} />
              <Row label="p95 latency" value={formatMs(window.p95Ms)} />
              <Row label="Tokens in" value={String(window.tokensIn)} />
              <Row label="Tokens out" value={String(window.tokensOut)} />
              <Row label="Cost" value={formatUsd(window.costUsd)} />
              <Row label="Pending approvals" value={String(window.pendingApprovals)} />
              <Row label="Oldest pending" value={formatAge(window.oldestPendingAgeMs)} />
              <Row label="Model error rate" value={formatRate(window.modelErrorRate)} />
            </dl>
            <h3 className="mt-4 text-[13px] text-lg-ink">Tool errors</h3>
            {window.toolErrors.length === 0 ? (
              <p className="mt-2 text-[13px] text-lg-muted">None</p>
            ) : (
              <ul className="mt-2 grid gap-1 text-[13px]">
                {window.toolErrors.map((group) => (
                  <li key={`${group.connectorId}/${group.tool}`} className="flex justify-between gap-3">
                    <span className="min-w-0 break-all text-lg-body">
                      {group.connectorName} / {group.tool}
                    </span>
                    <span className="font-num text-lg-ink">{group.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-lg-muted">{label}</dt>
      <dd className="font-num text-lg-ink">{value}</dd>
    </div>
  );
}
