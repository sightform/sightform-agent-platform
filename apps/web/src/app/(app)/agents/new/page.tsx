import { redirect } from "next/navigation";
import { Button, PageHeader } from "@sightform/ui";
import { DEFAULT_MAX_STEPS } from "@/domain/types";
import { allows } from "@/server/access";
import { GrantModeFields } from "@/components/grant-modes";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { createAgentAction } from "@/server/actions";
import { getModels, getStore } from "@/server/container";
import { builderModels, readModelList, visibleModels } from "@/seams/model";
import { currentSession } from "@/server/session";

export const dynamic = "force-dynamic";

export default async function NewAgentPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const session = await currentSession();
  if (!session) redirect("/login");
  if (!allows(session.role, "writeAgents")) redirect("/agents?error=You%20cannot%20create%20agents");
  const { error } = await searchParams;
  const store = await getStore();
  const [listed, org, connectors] = await Promise.all([readModelList(getModels()), store.org.get(), store.connectors.list()]);
  const models = builderModels(visibleModels(listed.models, org?.allowedModels), undefined, process.env.MODEL_NAME || "mock-small");
  const cap = org?.defaultRunCapUsd ?? 1;
  const preferred = org?.defaultModel && models.some((model) => `${model.provider}/${model.model}` === org.defaultModel) ? org.defaultModel : "";

  return (
    <div>
      <PageHeader title="New agent" subtitle="Name, instructions, a model, and the tools this agent may call." />
      {error ? <p className="sf-plate mt-4 px-4 py-3 text-[13px]">{error}</p> : null}
      {listed.error ? <p className="sf-plate mt-4 px-4 py-3 text-[13px]">{listed.error}</p> : null}
      <form action={createAgentAction} className="sf-plate mt-6 grid max-w-xl gap-4 p-5">
        <div className="grid gap-1.5">
          <Label htmlFor="name">Name</Label>
          <Input id="name" name="name" required maxLength={80} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="instructions">Instructions</Label>
          <Textarea id="instructions" name="instructions" required />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="model">Model</Label>
          <select id="model" name="model" className="sf-field" required defaultValue={preferred || (models[0] ? `${models[0].provider}/${models[0].model}` : "")}>
            {models.map((model) => (
              <option key={`${model.provider}/${model.model}`} value={`${model.provider}/${model.model}`}>
                {model.provider}/{model.model}
              </option>
            ))}
          </select>
        </div>
        <GrantModeFields connectors={connectors} grants={[]} />
        <div className="grid gap-1.5">
          <Label htmlFor="trigger">Trigger</Label>
          <select id="trigger" name="trigger" className="sf-field" defaultValue="manual">
            <option value="manual">Manual</option>
            <option value="schedule">Schedule</option>
            <option value="webhook">Webhook</option>
          </select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="cron">Cron</Label>
          <Input id="cron" name="cron" defaultValue="0 7 * * *" />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="timezone">Timezone</Label>
          <Input id="timezone" name="timezone" defaultValue="UTC" />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="scheduleInput">Schedule input</Label>
          <Input id="scheduleInput" name="scheduleInput" placeholder="Optional text for each scheduled run" />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="replayWindowSec">Webhook replay window (seconds)</Label>
          <Input id="replayWindowSec" name="replayWindowSec" type="number" min="1" step="1" defaultValue={300} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="maxSteps">Max steps</Label>
          <Input id="maxSteps" name="maxSteps" type="number" min="1" max="100" step="1" defaultValue={DEFAULT_MAX_STEPS} required />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="concurrency">Concurrency</Label>
          <Input id="concurrency" name="concurrency" type="number" min="1" max="8" step="1" defaultValue={1} required />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="maxOutputTokens">Max output tokens</Label>
          <Input id="maxOutputTokens" name="maxOutputTokens" type="number" min="16" max="128000" step="1" placeholder="Provider default" />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="runCapUsd">Run cap (USD)</Label>
          <Input id="runCapUsd" name="runCapUsd" type="number" min="0.0001" step="any" defaultValue={cap} required />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" name="intent" value="draft" variant="raised">
            Save draft
          </Button>
          <Button type="submit" name="intent" value="activate" variant="black">
            Activate
          </Button>
        </div>
      </form>
    </div>
  );
}
