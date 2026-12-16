import { describe, expect, it } from "vitest";
import { createMemoryStore } from "@/db/memory-store";
import { GMAIL_TOOLS } from "@/gmail/gmail";
import { JOB_SCOUT_GRANTS, JOB_SCOUT_INSTRUCTIONS, PREVIOUS_JOB_SCOUT_INSTRUCTIONS, PREVIOUS_WEB_SCOUT_GRANTS, PREVIOUS_WEB_SCOUT_INSTRUCTIONS, seedJobHunt, stillMockFallback } from "./seed";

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

  it("rewrites an unmodified Job scout and leaves an unpublished draft alone", async () => {
    const store = createMemoryStore();
    const original = await store.agents.create({
      name: "Job scout",
      instructions: "Search for new postings and summarize the ones that fit. Do not contact anyone.",
      model: { provider: "mock", model: "mock-small" },
      tools: [{ connectorId: "mock", tool: "lookup_note" }],
      triggers: [{ kind: "schedule", cron: "0 7 * * *", tz: "UTC", input: "Search for new postings." }],
      limits: { maxSteps: 4, maxUsdPerRun: 1, maxUsdPerDay: 25 },
      status: "active",
    });
    await seedJobHunt(store);
    const seeded = await store.agents.get(original.id);
    expect(seeded?.tools).toEqual(JOB_SCOUT_GRANTS);
    expect(seeded?.instructions).toMatch(/boards-api.greenhouse.io/);
    expect(seeded?.tools.find((tool) => tool.tool === "web_fetch")?.maxCalls).toBe(3);
    expect(seeded?.instructions).toBe(JOB_SCOUT_INSTRUCTIONS);
    expect(seeded?.triggers[0]).toMatchObject({ tz: "America/Chicago" });
    expect(seeded?.limits.maxSteps).toBeGreaterThanOrEqual(8);
    const version = seeded?.version;
    await seedJobHunt(store);
    expect((await store.agents.get(original.id))?.version).toBe(version);
    expect((await store.agents.list()).filter((agent) => agent.name === "Job scout")).toHaveLength(1);

    await store.agents.update(original.id, { model: { provider: "llamacpp", model: "local" } });
    const drafted = await store.agents.get(original.id);
    await seedJobHunt(store);
    const left = await store.agents.get(original.id);
    expect(left?.model).toEqual({ provider: "llamacpp", model: "local" });
    expect(left?.publishedVersionId).toBe(drafted?.publishedVersionId);
    expect(left?.instructions).toBe(JOB_SCOUT_INSTRUCTIONS);
    expect((await store.agents.list()).filter((agent) => agent.name === "Job scout")).toHaveLength(1);
  });

  it("tightens the previous web seed and leaves a customized instruction alone", async () => {
    const store = createMemoryStore();
    const scout = await store.agents.create({
      name: "Job scout",
      instructions: PREVIOUS_JOB_SCOUT_INSTRUCTIONS,
      model: { provider: "mock", model: "mock-small" },
      tools: JOB_SCOUT_GRANTS,
      triggers: [{ kind: "schedule", cron: "0 7 * * *", tz: "America/Chicago", input: "Search for new postings matching the role and keywords." }],
      limits: { maxSteps: 8, maxUsdPerRun: 1, maxUsdPerDay: 25 },
      status: "active",
    });
    await seedJobHunt(store);
    expect((await store.agents.get(scout.id))?.instructions).toMatch(/at most 3 web searches/);
    await store.agents.update(scout.id, { instructions: "Owner wording." });
    await store.agents.activate(scout.id);
    await seedJobHunt(store);
    expect((await store.agents.get(scout.id))?.instructions).toBe("Owner wording.");
    const priorStore = createMemoryStore();
    const prior = await priorStore.agents.create({
      name: "Job scout",
      instructions: PREVIOUS_WEB_SCOUT_INSTRUCTIONS,
      model: { provider: "mock", model: "mock-small" },
      tools: PREVIOUS_WEB_SCOUT_GRANTS,
      triggers: [{ kind: "schedule", cron: "0 7 * * *", tz: "America/Chicago", input: "Search for new postings matching the role and keywords." }],
      limits: { maxSteps: 8, maxUsdPerRun: 1, maxUsdPerDay: 25 },
      status: "active",
    });
    await seedJobHunt(priorStore);
    const moved = await priorStore.agents.get(prior.id);
    expect(moved?.tools.find((tool) => tool.tool === "web_search")?.maxCalls).toBe(3);
    expect(moved?.tools.find((tool) => tool.tool === "web_fetch")?.maxCalls).toBe(3);
    expect(moved?.instructions).toMatch(/api.ashbyhq.com/);
    expect((await priorStore.agents.list()).filter((agent) => agent.name === "Job scout")).toHaveLength(1);
  });
});

function freshAgents(agents: { name: string; tools: { connectorId: string; tool: string; mode?: string }[] }[], name: string) {
  return agents.find((agent) => agent.name === name)?.tools;
}
