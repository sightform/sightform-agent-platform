import { describe, expect, it } from "vitest";
import { createMemoryStore } from "@/db/memory-store";
import { seedJobHunt } from "./seed";

describe("job-hunt seed", () => {
  it("creates the three showcase agents once", async () => {
    const store = createMemoryStore();
    await seedJobHunt(store);
    await seedJobHunt(store);
    const names = (await store.agents.list()).map((agent) => agent.name).sort();
    expect(names).toEqual(["Job scout", "Outreach drafter", "Resume tailor"]);
    const scout = (await store.agents.list()).find((agent) => agent.name === "Job scout");
    expect(scout?.triggers[0]).toMatchObject({ kind: "schedule", cron: "0 7 * * *" });
    const outreach = (await store.agents.list()).find((agent) => agent.name === "Outreach drafter");
    expect(outreach?.tools).toEqual([{ connectorId: "mock", tool: "send_note" }]);
  });
});
