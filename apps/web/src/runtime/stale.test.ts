import { describe, expect, it } from "vitest";
import { createMemoryStore } from "@/db/memory-store";
import { DEFAULT_MAX_STEPS } from "@/domain/types";
import { STALE_RUN_MESSAGE, sweepStaleRuns } from "./stale";
import { executeAgentRun } from "./execute";
import { MockLanguageModelV3 } from "ai/test";
import type { LanguageModel } from "ai";
import type { ModelProvider } from "@/seams/model";

describe("stale runs", () => {
  it("fails a running run with no recent step and leaves a fresh one", async () => {
    const store = createMemoryStore();
    await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: false });
    const agent = await store.agents.create({
      name: "Stale",
      instructions: "Wait.",
      model: { provider: "fake", model: "fake-1" },
      limits: { maxSteps: DEFAULT_MAX_STEPS, maxUsdPerRun: 1, maxUsdPerDay: 25 },
    });
    const stale = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "old" });
    await store.runs.claim(stale.id);
    const fresh = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "new" });
    await store.runs.claim(fresh.id);
    const waiting = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "hold" });
    await store.runs.update(waiting.id, { status: "waiting_approval", startedAt: new Date(Date.now() - 60 * 60 * 1000) });
    await store.runs.update(stale.id, { startedAt: new Date(Date.now() - 60 * 60 * 1000) });
    const now = new Date();
    await store.runs.appendStep(fresh.id, {
      kind: "llm",
      model: agent.model,
      tokensIn: 1,
      tokensOut: 1,
      costUsd: 0,
      text: "working",
      ms: 1,
      startedAt: now,
      endedAt: now,
    });
    await store.runs.update(fresh.id, { startedAt: new Date(Date.now() - 60 * 60 * 1000) });

    const failed = await sweepStaleRuns(store, new Date(), 15 * 60 * 1000);
    expect(failed).toEqual([stale.id]);
    expect((await store.runs.get(stale.id))?.status).toBe("failed");
    expect((await store.runs.get(stale.id))?.error).toBe(STALE_RUN_MESSAGE);
    expect((await store.runs.get(fresh.id))?.status).toBe("running");
    expect((await store.runs.get(waiting.id))?.status).toBe("waiting_approval");
  });

  it("recovers a stale running run when execution is retried", async () => {
    const store = createMemoryStore();
    await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: false });
    const agent = await store.agents.create({
      name: "Retry",
      instructions: "Wait.",
      model: { provider: "fake", model: "fake-1" },
      limits: { maxSteps: 4, maxUsdPerRun: 1, maxUsdPerDay: 25 },
    });
    const run = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "Go" });
    await store.runs.claim(run.id);
    await store.runs.update(run.id, { startedAt: new Date(Date.now() - 60 * 60 * 1000) });
    let calls = 0;
    const model = new MockLanguageModelV3({
      provider: "fake",
      modelId: "fake-1",
      doGenerate: async () => {
        calls += 1;
        throw new Error("should not run");
      },
    });
    const models: ModelProvider = {
      id: "mock",
      async getModel() {
        return model as unknown as LanguageModel;
      },
      async listModels() {
        return [];
      },
      price() {
        return { inUsdPer1M: 0, outUsdPer1M: 0 };
      },
    };
    const finished = await executeAgentRun(run.id, { store, models });
    expect(calls).toBe(0);
    expect(finished?.status).toBe("failed");
    expect(finished?.error).toBe(STALE_RUN_MESSAGE);
  });
});
