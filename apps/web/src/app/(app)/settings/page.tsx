import { Button, PageHeader } from "@sightform/ui";
import { formatUsd } from "@/domain/cost";
import { setPauseAllAction } from "@/server/actions";
import { getModels, getStore } from "@/server/container";
import { readModelList } from "@/seams/model";
import { createEnvSecretStore } from "@/seams/secrets";
import { currentSession } from "@/server/session";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const session = await currentSession();
  if (session?.role !== "owner") {
    return (
      <div>
        <PageHeader title="Settings" subtitle="Owner only." />
        <p className="sf-plate mt-6 p-6 text-[14px] text-lg-muted">Settings are limited to the owner.</p>
      </div>
    );
  }
  const store = await getStore();
  const [org, users, connectors] = await Promise.all([store.org.get(), store.users.list(), store.connectors.list()]);
  const models = getModels();
  const listedResult = await readModelList(models);
  const listed = listedResult.models;
  const secrets = createEnvSecretStore();
  const keySet = await secrets.exists({ key: "model/api-key" });
  const connectorRows = await Promise.all(
    connectors.map(async (connector) => ({
      id: connector.id,
      name: connector.name,
      url: connector.url,
      tools: connector.tools.map((tool) => tool.name).join(", "),
      secretKey: connector.authSecret?.key ?? "none",
      secretSet: connector.authSecret ? await secrets.exists(connector.authSecret) : false,
    })),
  );

  return (
    <div>
      <PageHeader title="Settings" subtitle="Caps are enforced when an agent runs. Pause all is the kill switch." />
      <section className="sf-plate mt-6 p-5">
        <h2 className="text-[16px] text-lg-ink">Pause all</h2>
        <p className="mt-2 text-[14px] text-lg-body">
          {org?.paused ? "All runs are paused. New runs will not start." : "Runs are allowed. Turning this on stops new runs and denies approvals that are waiting."}
        </p>
        <form action={setPauseAllAction} className="mt-3">
          <input type="hidden" name="paused" value={org?.paused ? "0" : "1"} />
          <Button type="submit" variant="black">
            {org?.paused ? "Resume runs" : "Pause all"}
          </Button>
        </form>
      </section>
      <section className="sf-plate mt-4 p-5">
        <h2 className="text-[16px] text-lg-ink">Members</h2>
        <ul className="mt-3 grid gap-2 text-[14px]">
          {users.map((user) => (
            <li key={user.id} className="flex justify-between gap-3">
              <span>{user.email}</span>
              <span className="text-lg-muted">{user.role}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[12px] text-lg-muted">Invites are not in this version.</p>
      </section>
      <section className="sf-plate mt-4 p-5">
        <h2 className="text-[16px] text-lg-ink">Models and budgets</h2>
        <dl className="mt-3 grid gap-2 text-[14px]">
          <Row label="Provider" value={models.id} />
          <Row label="Models" value={listed.map((model) => `${model.provider}/${model.model}`).join(", ") || "—"} />
          <Row label="Org" value={org?.name ?? "—"} />
          <Row label="Daily cap" value={formatUsd(org?.dailyCapUsd ?? 0)} />
          <Row label="Default run cap" value={formatUsd(org?.defaultRunCapUsd ?? 0)} />
          <Row label="Trace retention" value={`${org?.traceRetentionDays ?? 0} days`} />
        </dl>
        {listedResult.error ? <p className="mt-3 text-[13px] text-lg-ink">{listedResult.error}</p> : null}
        <p className="mt-3 text-[12px] text-lg-muted">A run does not start once today's spend reaches the daily cap. Each run also stops at its own cap.</p>
      </section>
      <section className="sf-plate mt-4 p-5">
        <h2 className="text-[16px] text-lg-ink">Secrets</h2>
        <p className="mt-3 text-[14px]">
          model/api-key: <span className="font-num">{keySet ? "set" : "not set"}</span>
        </p>
        <ul className="mt-3 grid gap-3 text-[14px]">
          {connectorRows.map((connector) => (
            <li key={connector.id}>
              <p className="text-lg-ink">{connector.name}</p>
              <p className="text-[12px] text-lg-muted">{connector.url}</p>
              <p className="text-[12px] text-lg-muted">Tools: {connector.tools || "none"}</p>
              <p className="text-[12px] text-lg-muted">
                {connector.secretKey}: {connector.secretSet ? "set" : "not set"}
              </p>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[12px] text-lg-muted">Names only. The value never appears here.</p>
      </section>
      <section className="sf-plate mt-4 p-5">
        <h2 className="text-[16px] text-lg-ink">Tracing</h2>
        <p className="mt-3 text-[14px]">
          OTLP export: {process.env.OTEL_EXPORTER_OTLP_ENDPOINT || process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT ? "configured" : "off"}
        </p>
        <p className="mt-2 text-[12px] text-lg-muted">Each run stores a trace id. The UI reads steps from Postgres, so a collector is optional.</p>
      </section>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-lg-muted">{label}</dt>
      <dd className="text-right text-lg-ink">{value}</dd>
    </div>
  );
}
