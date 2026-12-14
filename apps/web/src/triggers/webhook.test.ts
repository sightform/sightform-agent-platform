import { describe, expect, it } from "vitest";
import { createMemoryStore } from "@/db/memory-store";
import { createEnvSecretStore } from "@/seams/secrets";
import { acceptWebhook, signWebhook } from "./webhook";

const secret = "webhook-secret-not-real";
const now = new Date("2026-06-01T12:00:00Z");

async function agent() {
  const store = createMemoryStore();
  await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: false });
  const created = await store.agents.create({
    name: "Hook",
    instructions: "Read the hook.",
    model: { provider: "mock", model: "mock-small" },
    limits: { maxSteps: 4, maxUsdPerRun: 1, maxUsdPerDay: 25 },
    triggers: [{ kind: "webhook", secretRef: { key: "webhook/signing" }, replayWindowSec: 300 }],
  });
  const secrets = createEnvSecretStore({ WEBHOOK_SIGNING_SECRET: secret });
  const queued: string[] = [];
  return { store, created, secrets, engine: { async enqueue(runId: string) { queued.push(runId); } }, queued };
}

describe("signed webhooks", () => {
  it("starts a run for a fresh signature and rejects a replay or a bad signature", async () => {
    const { store, created, secrets, engine, queued } = await agent();
    const body = "New posting";
    const timestamp = String(Math.floor(now.getTime() / 1000));
    const signature = signWebhook(secret, timestamp, body);
    const ok = await acceptWebhook({ store, secrets, engine, agentId: created.id, body, timestamp, signature, now });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect((await store.runs.get(ok.runId))?.trigger).toBe("webhook");
      expect((await store.runs.get(ok.runId))?.input).toBe(body);
    }
    const replay = await acceptWebhook({ store, secrets, engine, agentId: created.id, body, timestamp, signature, now });
    expect(replay).toMatchObject({ ok: false, status: 409, error: "Replay" });
    const bad = await acceptWebhook({
      store,
      secrets,
      engine,
      agentId: created.id,
      body,
      timestamp,
      signature: "f".repeat(64),
      now,
    });
    expect(bad).toMatchObject({ ok: false, status: 401, error: "Bad signature" });
    const stale = await acceptWebhook({
      store,
      secrets,
      engine,
      agentId: created.id,
      body: "later",
      timestamp: String(Math.floor(now.getTime() / 1000) - 5000),
      signature: signWebhook(secret, String(Math.floor(now.getTime() / 1000) - 5000), "later"),
      now,
    });
    expect(stale).toMatchObject({ ok: false, status: 401, error: "Stale webhook" });
    expect(queued).toHaveLength(1);
    await store.agents.update(created.id, { status: "paused" });
    const paused = await acceptWebhook({
      store,
      secrets,
      engine,
      agentId: created.id,
      body: "while paused",
      timestamp,
      signature: signWebhook(secret, timestamp, "while paused"),
      now,
    });
    expect(paused).toMatchObject({ ok: false, status: 409, error: "This agent is paused." });
  });
});
