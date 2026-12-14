import { createHmac, timingSafeEqual } from "node:crypto";
import type { Trigger } from "@/domain/types";
import type { SecretStore } from "@/seams/secrets";
import type { Store } from "@/seams/store";
import type { RunEngine } from "@/seams/engine";

export const WEBHOOK_SECRET_REF = "webhook/signing";

export function signWebhook(secret: string, timestamp: string, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

export function signaturesMatch(provided: string, expected: string): boolean {
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  if (left.length !== right.length || left.length === 0) return false;
  return timingSafeEqual(left, right);
}

export function webhookFresh(timestamp: string, nowMs: number, windowSec: number): boolean {
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds)) return false;
  return Math.abs(nowMs / 1000 - seconds) <= windowSec;
}

export async function acceptWebhook(input: {
  store: Store;
  secrets: SecretStore;
  engine: Pick<RunEngine, "enqueue">;
  agentId: string;
  body: string;
  timestamp: string;
  signature: string;
  now?: Date;
  paused?: boolean;
}): Promise<{ ok: true; runId: string } | { ok: false; status: number; error: string }> {
  if (input.paused) return { ok: false, status: 409, error: "All runs are paused." };
  const agent = await input.store.agents.get(input.agentId);
  const published = agent?.publishedVersionId ? await input.store.versions.get(agent.publishedVersionId) : null;
  const triggers = published?.triggers ?? agent?.triggers ?? [];
  const trigger = triggers.find((item): item is Extract<Trigger, { kind: "webhook" }> => item.kind === "webhook");
  if (!agent || !trigger) return { ok: false, status: 404, error: "Not found" };
  if (agent.status !== "active") return { ok: false, status: 409, error: "This agent is paused." };
  const now = input.now ?? new Date();
  if (!webhookFresh(input.timestamp, now.getTime(), trigger.replayWindowSec)) {
    return { ok: false, status: 401, error: "Stale webhook" };
  }
  let secret: string;
  try {
    secret = await input.secrets.get(trigger.secretRef);
  } catch {
    return { ok: false, status: 401, error: "Webhook secret is not set" };
  }
  const expected = signWebhook(secret, input.timestamp, input.body);
  if (!signaturesMatch(input.signature, expected)) return { ok: false, status: 401, error: "Bad signature" };
  const claimed = await input.store.webhooks.claim(agent.id, input.signature, now);
  if (!claimed) return { ok: false, status: 409, error: "Replay" };
  const run = await input.store.runs.create({
    agentId: agent.id,
    agentVersion: published?.version ?? agent.version,
    agentVersionId: published?.id ?? agent.publishedVersionId,
    trigger: "webhook",
    input: input.body.slice(0, 4000) || "Webhook",
  });
  await input.engine.enqueue(run.id);
  return { ok: true, runId: run.id };
}
