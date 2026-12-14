import { describe, expect, it } from "vitest";
import { createMemoryStore } from "@/db/memory-store";
import { seedJobHunt, stillMockFallback } from "./seed";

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

  it("binds resume and outreach to a connected server, and leaves a customized agent alone", async () => {
    const store = createMemoryStore();
    await seedJobHunt(store);
    await store.connectors.save({
      id: "wiki",
      name: "DeepWiki",
      url: "https://mcp.deepwiki.com/mcp",
      status: "ok",
      tools: [
        { name: "ask", description: "Ask", readOnlyHint: true, untrusted: true },
        { name: "edit", description: "Edit", untrusted: true },
      ],
    });
    const tailor = (await store.agents.list()).find((agent) => agent.name === "Resume tailor");
    await store.agents.update(tailor!.id, { tools: [{ connectorId: "mock", tool: "lookup_note", mode: "deny" }] });
    await seedJobHunt(store);
    const agents = await store.agents.list();
    expect(agents.find((agent) => agent.name === "Resume tailor")?.tools).toEqual([{ connectorId: "mock", tool: "lookup_note", mode: "deny" }]);
    expect(agents.find((agent) => agent.name === "Outreach drafter")?.tools).toEqual([{ connectorId: "wiki", tool: "edit", mode: "approve" }]);
    expect(agents.find((agent) => agent.name === "Job scout")?.tools).toEqual([{ connectorId: "mock", tool: "lookup_note" }]);
    const fresh = createMemoryStore();
    await fresh.connectors.save({
      id: "wiki",
      name: "DeepWiki",
      url: "https://mcp.deepwiki.com/mcp",
      status: "ok",
      tools: [
        { name: "ask", description: "Ask", readOnlyHint: true, untrusted: true },
        { name: "edit", description: "Edit", untrusted: true },
      ],
    });
    await seedJobHunt(fresh);
    const seeded = await fresh.agents.list();
    expect(seeded.find((agent) => agent.name === "Resume tailor")?.tools).toEqual([{ connectorId: "wiki", tool: "ask", mode: "auto" }]);
    expect(seeded.find((agent) => agent.name === "Outreach drafter")?.tools).toEqual([{ connectorId: "wiki", tool: "edit", mode: "approve" }]);
  });

  it("rebinds a mock grant whose jsonb keys are tool then connectorId", async () => {
    const reversed = { tool: "lookup_note", connectorId: "mock" };
    expect(stillMockFallback([reversed], "read")).toBe(true);
    expect(JSON.stringify([reversed])).not.toBe(JSON.stringify([{ connectorId: "mock", tool: "lookup_note" }]));
    const store = createMemoryStore();
    await seedJobHunt(store);
    const tailor = (await store.agents.list()).find((agent) => agent.name === "Resume tailor");
    await store.agents.update(tailor!.id, { tools: [reversed] });
    const version = (await store.agents.get(tailor!.id))?.version;
    await seedJobHunt(store);
    expect((await store.agents.get(tailor!.id))?.version).toBe(version);
    await store.connectors.save({
      id: "wiki",
      name: "Anahana",
      url: "https://www.anahana.com/mcp",
      authType: "oauth",
      status: "ok",
      tools: [{ name: "read_page", description: "Read", readOnlyHint: true, untrusted: true }],
    });
    await seedJobHunt(store);
    expect((await store.agents.get(tailor!.id))?.tools).toEqual([{ connectorId: "wiki", tool: "read_page", mode: "auto" }]);
  });
});
