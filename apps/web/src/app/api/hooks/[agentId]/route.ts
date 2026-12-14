import { PAUSE_ALL_MESSAGE } from "@/domain/types";
import { getEngine, getSecrets, getStore } from "@/server/container";
import { acceptWebhook } from "@/triggers/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ agentId: string }> }) {
  const { agentId } = await ctx.params;
  const store = await getStore();
  const org = await store.org.get();
  const result = await acceptWebhook({
    store,
    secrets: getSecrets(),
    engine: getEngine(),
    agentId,
    body: await req.text(),
    timestamp: req.headers.get("x-sightform-timestamp") ?? "",
    signature: req.headers.get("x-sightform-signature") ?? "",
    paused: org?.paused === true,
  });
  if (!result.ok) {
    const error = result.error === "All runs are paused." ? PAUSE_ALL_MESSAGE : result.error;
    return Response.json({ error }, { status: result.status });
  }
  return Response.json({ runId: result.runId });
}
