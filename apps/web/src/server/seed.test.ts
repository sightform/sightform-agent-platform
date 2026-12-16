import { describe, expect, it } from "vitest";
import { createMemoryStore } from "@/db/memory-store";
import { GMAIL_TOOLS } from "@/gmail/gmail";
import { JOB_SCOUT_GRANTS, seedJobHunt, stillMockFallback } from "./seed";

describe("job-hunt seed", () => {
  it("creates the three showcase agents once", async () => {
    const store = createMemoryStore();
    await seedJobHunt(store);
    await seedJobHunt(store);
    const names = (await store.agents.list()).map((agent) => agent.name).sort();
    expect(names).toEqual(["Job scout", "Outreach drafter", "Resume tailor"]);
    const scout = (await store.agents.list()).find((agent) => agent.name === "Job scout");
    expect(scout?.triggers[0]).toMatchObject({ kind: "schedule", cron: "0 7 * * *", tz: "America/Chicago" });
    expect(scout?.tools).toEqual(JOB_SCOUT_GRANTS);
    expect(scout?.instructions).toMatch(/Greenhouse/);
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
    expect(agents.find((agent) => agent.name === "Job scout")?.tools).toEqual(JOB_SCOUT_GRANTS);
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

  it("binds outreach to Gmail create_draft and leaves a custom grant alone", async () => {
    const store = createMemoryStore();
    await seedJobHunt(store);
    const gmail = {
      id: "gmail",
      name: "Gmail",
      url: "https://gmail.googleapis.com",
      kind: "gmail" as const,
      authType: "oauth" as const,
      status: "ok" as const,
      tools: GMAIL_TOOLS,
    };
    await store.connectors.save(gmail);
    await seedJobHunt(store);
    const outreach = (await store.agents.list()).find((agent) => agent.name === "Outreach drafter");
    expect(outreach?.tools).toEqual([{ connectorId: "gmail", tool: "create_draft", mode: "approve" }]);
    await store.agents.update(outreach!.id, { tools: [{ connectorId: "mock", tool: "send_note", mode: "deny" }] });
    await seedJobHunt(store);
    expect((await store.agents.get(outreach!.id))?.tools).toEqual([{ connectorId: "mock", tool: "send_note", mode: "deny" }]);
    const fresh = createMemoryStore();
    await fresh.connectors.save({
      id: "gmail",
      name: "Gmail",
      url: "https://gmail.googleapis.com",
      kind: "gmail",
      authType: "oauth",
      status: "ok",
      tools: GMAIL_TOOLS,
    });
    await seedJobHunt(fresh);
    expect(freshAgents(await fresh.agents.list(), "Outreach drafter")).toEqual([{ connectorId: "gmail", tool: "create_draft", mode: "approve" }]);
  });

  it("rewrites Job scout only while it still has the original mock grant", async () => {
    const store = createMemoryStore();
    await seedJobHunt(store);
    const scout = (await store.agents.list()).find((agent) => agent.name === "Job scout");
    const version = scout?.version;
    await seedJobHunt(store);
    expect((await store.agents.get(scout!.id))?.version).toBe(version);
    await store.agents.update(scout!.id, {
      tools: [{ connectorId: "mock", tool: "lookup_note", mode: "deny" }],
      triggers: [{ kind: "schedule", cron: "0 9 * * *", tz: "UTC" }],
    });
    await seedJobHunt(store);
    const kept = await store.agents.get(scout!.id);
    expect(kept?.tools).toEqual([{ connectorId: "mock", tool: "lookup_note", mode: "deny" }]);
    expect(kept?.triggers[0]).toMatchObject({ cron: "0 9 * * *", tz: "UTC" });
    await store.agents.update(scout!.id, {
      tools: [{ connectorId: "mock", tool: "lookup_note" }],
      triggers: [{ kind: "schedule", cron: "0 7 * * *", tz: "UTC" }],
      instructions: "Old scout.",
    });
    await seedJobHunt(store);
    const moved = await store.agents.get(scout!.id);
    expect(moved?.tools).toEqual(JOB_SCOUT_GRANTS);
    expect(moved?.triggers[0]).toMatchObject({ tz: "America/Chicago" });
    expect(moved?.instructions).toMatch(/Never contact anyone/);
  });
});

function freshAgents(agents: { name: string; tools: { connectorId: string; tool: string; mode?: string }[] }[], name: string) {
  return agents.find((agent) => agent.name === name)?.tools;
}
