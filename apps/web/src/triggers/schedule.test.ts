import { describe, expect, it } from "vitest";
import { createMemoryStore } from "@/db/memory-store";
import { cronMatches, minuteKey, tickSchedules } from "./schedule";

const sevenUtc = new Date("2026-01-05T07:00:30Z");

describe("schedules", () => {
  it("matches a daily cron in the named timezone", () => {
    expect(cronMatches("0 7 * * *", sevenUtc, "UTC")).toBe(true);
    expect(cronMatches("0 8 * * *", sevenUtc, "UTC")).toBe(false);
    expect(cronMatches("0 1 * * *", sevenUtc, "America/Chicago")).toBe(true);
    expect(cronMatches("not a cron", sevenUtc, "UTC")).toBe(false);
  });

  it("fires once per matching minute", async () => {
    const store = createMemoryStore();
    await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: false });
    await store.agents.create({
      name: "Job scout",
      instructions: "Look.",
      model: { provider: "mock", model: "mock-small" },
      limits: { maxSteps: 4, maxUsdPerRun: 1, maxUsdPerDay: 25 },
      triggers: [{ kind: "schedule", cron: "0 7 * * *", tz: "UTC", input: "Morning sweep." }],
    });
    const queued: string[] = [];
    const engine = { async enqueue(runId: string) { queued.push(runId); } };
    const first = await tickSchedules(store, engine, sevenUtc);
    const second = await tickSchedules(store, engine, new Date(sevenUtc.getTime() + 10_000));
    expect(first).toHaveLength(1);
    expect(second).toEqual([]);
    expect(queued).toEqual(first);
    const run = await store.runs.get(first[0]!);
    expect(run?.trigger).toBe("schedule");
    expect(run?.input).toBe("Morning sweep.");
    expect(minuteKey(run!.startedAt, "UTC")).toBe(minuteKey(sevenUtc, "UTC"));
  });

  it("does not fire a paused agent", async () => {
    const store = createMemoryStore();
    await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: false });
    const agent = await store.agents.create({
      name: "Job scout",
      instructions: "Look.",
      model: { provider: "mock", model: "mock-small" },
      limits: { maxSteps: 4, maxUsdPerRun: 1, maxUsdPerDay: 25 },
      status: "paused",
      triggers: [{ kind: "schedule", cron: "* * * * *", tz: "UTC" }],
    });
    const created = await tickSchedules(store, { async enqueue() {} }, sevenUtc);
    expect(created).toEqual([]);
    await store.agents.delete(agent.id);
    expect(await store.agents.get(agent.id)).toBeNull();
  });

  it("does not fire while pause-all is on", async () => {
    const store = createMemoryStore();
    await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: true });
    await store.agents.create({
      name: "Job scout",
      instructions: "Look.",
      model: { provider: "mock", model: "mock-small" },
      limits: { maxSteps: 4, maxUsdPerRun: 1, maxUsdPerDay: 25 },
      triggers: [{ kind: "schedule", cron: "* * * * *", tz: "UTC" }],
    });
    const created = await tickSchedules(store, { async enqueue() {} }, sevenUtc);
    expect(created).toEqual([]);
  });
});
