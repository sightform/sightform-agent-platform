import { Button, PageHeader } from "@sightform/ui";
import { formatUsd } from "@/domain/cost";
import { loadPriceTable } from "@/config/prices";
import { saveSettingsAction, setPauseAllAction } from "@/server/actions";
import { getModels, getStore } from "@/server/container";
import { readModelList } from "@/seams/model";
import { createEnvSecretStore } from "@/seams/secrets";
import { currentSession } from "@/server/session";

export const dynamic = "force-dynamic";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const { error, saved } = await searchParams;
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
  const [org, users, connectors, changes] = await Promise.all([
    store.org.get(),
    store.users.list(),
    store.connectors.list(),
    store.settingsChanges.list(),
  ]);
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
      {error ? <p className="sf-plate mt-4 px-4 py-3 text-[13px]">{error}</p> : null}
      {saved ? <p className="sf-plate mt-4 px-4 py-3 text-[13px]">Saved.</p> : null}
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
        <p className="mt-2 text-[13px] text-lg-muted">Provider {models.id}. Leave allowed models empty to offer every model this provider lists.</p>
        {listedResult.error ? <p className="mt-3 text-[13px] text-lg-ink">{listedResult.error}</p> : null}
        <form action={saveSettingsAction} className="mt-4 grid max-w-xl gap-3">
          <label className="grid gap-1 text-[13px] text-lg-muted">
            Default model
            <select name="defaultModel" defaultValue={org?.defaultModel ?? ""} className="sf-field" aria-label="Default model">
              <option value="">First listed model</option>
              {listed.map((model) => {
                const value = `${model.provider}/${model.model}`;
                return (
                  <option key={value} value={value}>
                    {value}
                  </option>
                );
              })}
            </select>
          </label>
          <label className="grid gap-1 text-[13px] text-lg-muted">
            Allowed models
            <input name="allowedModels" defaultValue={(org?.allowedModels ?? []).join(", ")} className="sf-field" aria-label="Allowed models" placeholder="provider/model, provider/model" />
          </label>
          <label className="grid gap-1 text-[13px] text-lg-muted">
            Daily cap (USD)
            <input name="dailyCapUsd" type="number" min="0.0001" step="any" required defaultValue={org?.dailyCapUsd ?? 25} className="sf-field" aria-label="Daily cap" />
          </label>
          <label className="grid gap-1 text-[13px] text-lg-muted">
            Default run cap (USD)
            <input name="defaultRunCapUsd" type="number" min="0.0001" step="any" required defaultValue={org?.defaultRunCapUsd ?? 1} className="sf-field" aria-label="Default run cap" />
          </label>
          <label className="grid gap-1 text-[13px] text-lg-muted">
            Trace retention (days)
            <input name="traceRetentionDays" type="number" min="1" max="3650" step="1" required defaultValue={org?.traceRetentionDays ?? 14} className="sf-field" aria-label="Trace retention" />
          </label>
          <label className="grid gap-1 text-[13px] text-lg-muted">
            OTLP endpoint
            <input name="otlpEndpoint" defaultValue={org?.otlpEndpoint ?? ""} className="sf-field" aria-label="OTLP endpoint" placeholder="https://collector.example/v1/traces" />
          </label>
          <p className="text-[12px] text-lg-muted">The saved endpoint applies after the process restarts. The running exporter still uses the environment variable.</p>
          <Button type="submit" variant="black">
            Save settings
          </Button>
        </form>
        <dl className="mt-4 grid gap-2 text-[14px]">
          <Row label="Daily cap" value={formatUsd(org?.dailyCapUsd ?? 0)} />
          <Row label="Default run cap" value={formatUsd(org?.defaultRunCapUsd ?? 0)} />
        </dl>
      </section>
      <section className="sf-plate mt-4 p-5">
        <h2 className="text-[16px] text-lg-ink">Prices</h2>
        <p className="mt-2 text-[13px] text-lg-muted">Read only. Override the file with PRICE_TABLE_PATH. Local models stay at zero.</p>
        <ul className="mt-3 grid gap-1 text-[14px]">
          {priceRows().map((row) => (
            <li key={row.name} className="flex justify-between gap-4">
              <span className="text-lg-muted">{row.name}</span>
              <span className="font-num text-lg-ink">
                {formatUsd(row.input)} in / {formatUsd(row.output)} out per 1M
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className="sf-plate mt-4 p-5">
        <h2 className="text-[16px] text-lg-ink">Settings changes</h2>
        {changes.length === 0 ? (
          <p className="mt-3 text-[13px] text-lg-muted">No changes yet.</p>
        ) : (
          <ul className="mt-3 grid gap-2 text-[13px]">
            {changes.slice(0, 20).map((change) => (
              <li key={change.id} className="text-lg-body">
                {change.field}: {change.oldValue || "empty"} → {change.newValue || "empty"}
              </li>
            ))}
          </ul>
        )}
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

function priceRows() {
  const table = loadPriceTable();
  return [
    { name: "llamacpp / local", input: table.llamacpp.inUsdPer1M, output: table.llamacpp.outUsdPer1M },
    { name: "mock", input: table.mock.inUsdPer1M, output: table.mock.outUsdPer1M },
    { name: "fallback", input: table.fallback.inUsdPer1M, output: table.fallback.outUsdPer1M },
    ...Object.entries(table.models).map(([name, price]) => ({ name, input: price.inUsdPer1M, output: price.outUsdPer1M })),
  ];
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-lg-muted">{label}</dt>
      <dd className="text-right text-lg-ink">{value}</dd>
    </div>
  );
}
