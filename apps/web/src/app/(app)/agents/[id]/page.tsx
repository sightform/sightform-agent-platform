import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Button, PageHeader } from "@sightform/ui";
import { formatUsd, formatWhen } from "@/domain/cost";
import { canWrite, type Trigger } from "@/domain/types";
import { allows } from "@/server/access";
import { blastRadiusWarning } from "@/gateway/policy";
import { openFetchWarning } from "@/web/guard";
import { createEnvSecretStore } from "@/seams/secrets";
import { WEBHOOK_SECRET_REF } from "@/triggers/webhook";
import { GrantModeFields } from "@/components/grant-modes";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RunLive } from "@/components/run-live";
import { deleteAgentAction, regenerateWebhookSecretAction, runAgentAction, setAgentStatusAction, testRunAction, updateAgentAction } from "@/server/actions";
import { getModels, getSecrets, getStore } from "@/server/container";
import { toRunView } from "@/server/view";
import { builderModels, readModelList, visibleModels } from "@/seams/model";
import { currentSession } from "@/server/session";

export const dynamic = "force-dynamic";

export default async function AgentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; saved?: string; test?: string; revealed?: string }>;
}) {
  const { id } = await params;
  const { error, saved, test, revealed } = await searchParams;
  let revealedSecret: string | undefined;
  if (revealed) {
    try {
      revealedSecret = await getSecrets().get({ key: `webhook/reveal/${id}` });
      await getSecrets().delete({ key: `webhook/reveal/${id}` });
    } catch {
      revealedSecret = undefined;
    }
  }
  const session = await currentSession();
  if (!session) redirect("/login");
  if (!allows(session.role, "readAgents")) redirect("/runs?error=Agents%20are%20not%20available%20for%20this%20role");
  const store = await getStore();
  const agent = await store.agents.get(id);
  if (!agent) notFound();
  const [listed, runs, connectors, published, org, testRun] = await Promise.all([
    readModelList(getModels()),
    store.runs.list(agent.id),
    store.connectors.list(),
    agent.publishedVersionId ? store.versions.get(agent.publishedVersionId) : Promise.resolve(null),
    store.org.get(),
    test ? store.runs.get(test) : Promise.resolve(null),
  ]);
  const models = builderModels(visibleModels(listed.models, org?.allowedModels), agent.model, process.env.MODEL_NAME || "mock-small");
  const writable = session ? canWrite(session.role) : false;
  const webhook = agent.triggers.find((trigger): trigger is Extract<Trigger, { kind: "webhook" }> => trigger.kind === "webhook");
  const schedule = agent.triggers.find((trigger): trigger is Extract<Trigger, { kind: "schedule" }> => trigger.kind === "schedule");
  const secretSet = webhook ? await createEnvSecretStore().exists({ key: WEBHOOK_SECRET_REF }) : false;
  const triggerLabel = schedule ? `schedule ${schedule.cron}` : webhook ? "webhook" : "manual";
  const modelValue = `${agent.model.provider}/${agent.model.model}`;
  const options = models;
  const warning = openFetchWarning(agent.tools, connectors) ?? blastRadiusWarning(agent.tools, connectors);

  return (
    <div>
      <PageHeader
        eyebrow="Agents"
        title={agent.name}
        subtitle={`${agent.status} · ${agent.version > 0 ? `version ${agent.version}` : "no version yet"} · ${triggerLabel} · cap ${formatUsd(agent.limits.maxUsdPerRun)}`}
      />
      {error ? <p className="sf-plate mt-4 px-4 py-3 text-[13px]">{error}</p> : null}
      {warning ? <p className="sf-plate mt-4 px-4 py-3 text-[13px]">{warning}</p> : null}
      {listed.error ? <p className="sf-plate mt-4 px-4 py-3 text-[13px]">{listed.error}</p> : null}
      {saved ? <p className="sf-plate mt-4 px-4 py-3 text-[13px]">Saved.</p> : null}
      {revealedSecret ? (
        <p className="sf-plate mt-4 px-4 py-3 text-[13px]">
          Webhook secret, shown once: <span className="font-num">{revealedSecret}</span>
        </p>
      ) : null}
      {published &&
      (published.instructions !== agent.instructions ||
        published.limits.maxSteps !== agent.limits.maxSteps ||
        JSON.stringify(published.tools) !== JSON.stringify(agent.tools)) ? (
        <p className="sf-plate mt-4 px-4 py-3 text-[13px]">Version {published.version} is live. This page is an unpublished draft.</p>
      ) : null}

      <form action={updateAgentAction} className="sf-plate mt-6 grid max-w-xl gap-4 p-5">
        <input type="hidden" name="agentId" value={agent.id} />
        <div className="grid gap-1.5">
          <Label htmlFor="name">Name</Label>
          <Input id="name" name="name" required maxLength={80} defaultValue={agent.name} disabled={!writable} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="instructions">Instructions</Label>
          <Textarea id="instructions" name="instructions" required defaultValue={agent.instructions} disabled={!writable} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="model">Model</Label>
          <select id="model" name="model" className="sf-field" defaultValue={modelValue} disabled={!writable}>
            {options.map((model) => {
              const value = `${model.provider}/${model.model}`;
              return (
                <option key={value} value={value}>
                  {value}
                </option>
              );
            })}
          </select>
        </div>
        <GrantModeFields connectors={connectors} grants={agent.tools} disabled={!writable} />
        <div className="grid gap-1.5">
          <Label htmlFor="trigger">Trigger</Label>
          <select id="trigger" name="trigger" className="sf-field" defaultValue={agent.triggers[0]?.kind ?? "manual"} disabled={!writable}>
            <option value="manual">Manual</option>
            <option value="schedule">Schedule</option>
            <option value="webhook">Webhook</option>
          </select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="cron">Cron</Label>
          <Input id="cron" name="cron" defaultValue={schedule?.cron ?? "0 7 * * *"} disabled={!writable} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="timezone">Timezone</Label>
          <Input id="timezone" name="timezone" defaultValue={schedule?.tz ?? "UTC"} disabled={!writable} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="scheduleInput">Schedule input</Label>
          <Input id="scheduleInput" name="scheduleInput" defaultValue={schedule?.input ?? ""} disabled={!writable} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="replayWindowSec">Webhook replay window (seconds)</Label>
          <Input id="replayWindowSec" name="replayWindowSec" type="number" min="1" step="1" defaultValue={webhook?.replayWindowSec ?? 300} disabled={!writable} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="maxSteps">Max steps</Label>
          <Input id="maxSteps" name="maxSteps" type="number" min="1" max="100" step="1" defaultValue={agent.limits.maxSteps} required disabled={!writable} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="concurrency">Concurrency</Label>
          <Input id="concurrency" name="concurrency" type="number" min="1" max="8" step="1" defaultValue={agent.limits.concurrency ?? 1} required disabled={!writable} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="maxOutputTokens">Max output tokens</Label>
          <Input
            id="maxOutputTokens"
            name="maxOutputTokens"
            type="number"
            min="16"
            max="128000"
            step="1"
            placeholder="Provider default"
            defaultValue={agent.limits.maxOutputTokens ?? ""}
            disabled={!writable}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="runCapUsd">Run cap (USD)</Label>
          <Input
            id="runCapUsd"
            name="runCapUsd"
            type="number"
            min="0.0001"
            step="any"
            defaultValue={agent.limits.maxUsdPerRun}
            required
            disabled={!writable}
          />
        </div>
        {writable ? (
          <div className="flex flex-wrap gap-2">
            <Button type="submit" name="intent" value="draft" variant="raised">
              Save draft
            </Button>
            <Button type="submit" name="intent" value="activate" variant="black">
              Activate
            </Button>
          </div>
        ) : (
          <p className="text-[13px] text-lg-muted">Viewers cannot edit agents.</p>
        )}
      </form>

      {writable ? (
        <section className="sf-plate mt-4 grid max-w-xl gap-3 p-5">
          <h2 className="text-[16px] text-lg-ink">{agent.status === "paused" ? "Paused" : agent.status === "draft" ? "Draft" : "Active"}</h2>
          <p className="text-[13px] text-lg-muted">A paused agent does not start from its schedule or webhook.</p>
          <form action={setAgentStatusAction}>
            <input type="hidden" name="agentId" value={agent.id} />
            <input type="hidden" name="status" value={agent.status === "paused" ? "active" : "paused"} />
            <Button type="submit" variant="raised">
              {agent.status === "paused" ? "Enable" : "Pause"}
            </Button>
          </form>
        </section>
      ) : null}

      {writable ? (
        <form action={testRunAction} className="sf-plate mt-4 grid max-w-xl gap-4 p-5">
          <h2 className="text-[16px] text-lg-ink">Test this draft</h2>
          <p className="text-[13px] text-lg-muted">Runs the unpublished draft. It stays off the spend totals.</p>
          <input type="hidden" name="agentId" value={agent.id} />
          <div className="grid gap-1.5">
            <Label htmlFor="testInput">Input</Label>
            <Textarea id="testInput" name="input" defaultValue="Run this task." />
          </div>
          <Button type="submit" variant="raised">
            Test draft
          </Button>
        </form>
      ) : null}
      {testRun && testRun.agentId === agent.id && testRun.isTest ? (
        <TestPanel runId={testRun.id} />
      ) : null}

      {writable ? (
        <form action={runAgentAction} className="sf-plate mt-4 grid max-w-xl gap-4 p-5">
          <input type="hidden" name="agentId" value={agent.id} />
          <div className="grid gap-1.5">
            <Label htmlFor="input">Input</Label>
            <Textarea id="input" name="input" defaultValue="Run this task." />
          </div>
          <Button type="submit" variant="black">
            Run
          </Button>
        </form>
      ) : null}

      {writable ? (
        <form action={deleteAgentAction} className="sf-plate mt-4 grid max-w-xl gap-3 p-5">
          <h2 className="text-[16px] text-lg-ink">Delete</h2>
          <p className="text-[13px] text-lg-muted">Type {agent.name} to confirm. Runs already stored stay in the history.</p>
          <Label htmlFor="confirmName">Agent name</Label>
          <Input id="confirmName" name="confirmName" autoComplete="off" />
          <input type="hidden" name="agentId" value={agent.id} />
          <Button type="submit" variant="ghost">
            Delete
          </Button>
        </form>
      ) : null}

      {schedule ? (
        <section className="sf-plate mt-4 max-w-xl p-5">
          <h2 className="text-[16px] text-lg-ink">Schedule</h2>
          <p className="mt-2 break-all text-[14px] text-lg-body">
            {schedule.cron} · {schedule.tz}
          </p>
          <p className="mt-1 text-[13px] text-lg-muted">{schedule.input || "Scheduled run."}</p>
        </section>
      ) : null}
      {webhook ? (
        <section className="sf-plate mt-4 max-w-xl p-5">
          <h2 className="text-[16px] text-lg-ink">Webhook</h2>
          <p className="mt-2 break-all font-num text-[13px] text-lg-body">POST /api/hooks/{agent.id}</p>
          <p className="mt-2 text-[13px] text-lg-muted">
            {WEBHOOK_SECRET_REF}: {secretSet ? "set" : "not set"}. Replay window {webhook.replayWindowSec}s.
          </p>
          <p className="mt-1 text-[13px] text-lg-muted">
            Send x-sightform-timestamp and x-sightform-signature, the hex HMAC of timestamp.body. The value never appears here.
          </p>
          {writable ? (
            <form action={regenerateWebhookSecretAction} className="mt-3">
              <input type="hidden" name="agentId" value={agent.id} />
              <Button type="submit" variant="raised" size="sm">
                Regenerate webhook secret
              </Button>
            </form>
          ) : null}
        </section>
      ) : null}

      <h2 className="mt-8 text-[18px] text-lg-ink">Recent runs</h2>
      {runs.length === 0 ? (
        <p className="sf-plate mt-3 p-4 text-[14px] text-lg-muted">No runs yet.</p>
      ) : (
        <ul className="mt-3 grid gap-2">
          {runs.slice(0, 8).map((run) => (
            <li key={run.id}>
              <Link href={`/runs/${run.id}`} className="sf-plate flex items-center justify-between gap-3 px-4 py-3 text-[14px]">
                <span>
                  {run.status.replaceAll("_", " ")}
                  {run.isTest ? " · Test" : ""}
                </span>
                <span className="font-num text-[12px] text-lg-muted">
                  {formatWhen(run.startedAt)} · {formatUsd(run.costUsd)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

async function TestPanel({ runId }: { runId: string }) {
  const store = await getStore();
  const run = await store.runs.get(runId);
  if (!run) return null;
  const [steps, agent, approvals, org] = await Promise.all([
    store.runs.steps(runId),
    store.agents.get(run.agentId),
    store.approvals.forRun(runId),
    store.org.get(),
  ]);
  return (
    <section className="sf-plate mt-4 max-w-3xl p-5">
        <RunLive initial={toRunView(run, steps, agent?.name ?? "Agent", approvals, org?.otlpEndpoint)} embedded canDecide={false} />
    </section>
  );
}
