import { describe, expect, it } from "vitest";
import { createMemoryStore } from "@/db/memory-store";
import { sweepRetention } from "./retention";

describe("retention", () => {
  it("deletes finished runs older than the window and keeps a waiting approval", async () => {
    const store = createMemoryStore();
    await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 7, paused: false });
    const agent = await store.agents.create({
      name: "Tester",
      instructions: "Be brief.",
      model: { provider: "mock", model: "mock" },
      limits: { maxSteps: 4, maxUsdPerRun: 1, maxUsdPerDay: 25 },
    });
    const oldAt = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    const old = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "old" });
    await store.runs.update(old.id, { status: "succeeded", startedAt: oldAt, endedAt: oldAt });
    await store.runs.appendStep(old.id, { kind: "error", message: "gone", ms: 0, startedAt: oldAt, endedAt: oldAt });
    const waiting = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "wait" });
    await store.runs.update(waiting.id, { status: "waiting_approval", startedAt: oldAt });
    const recent = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "new" });
    await store.runs.update(recent.id, { status: "succeeded" });

    expect(await sweepRetention(store)).toBe(1);
    expect(await store.runs.get(old.id)).toBeNull();
    expect(await store.runs.steps(old.id)).toHaveLength(0);
    expect((await store.runs.get(waiting.id))?.status).toBe("waiting_approval");
    expect((await store.runs.get(recent.id))?.status).toBe("succeeded");
  });
});
