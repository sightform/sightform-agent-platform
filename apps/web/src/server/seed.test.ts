import { describe, expect, it } from "vitest";
import { createMemoryStore } from "@/db/memory-store";
import { GMAIL_TOOLS } from "@/gmail/gmail";
import { DEV_OWNER_EMAIL, JOB_SCOUT_GRANTS, JOB_SCOUT_INSTRUCTIONS, PREVIOUS_JOB_SCOUT_INSTRUCTIONS, PREVIOUS_WEB_SCOUT_GRANTS, PREVIOUS_WEB_SCOUT_INSTRUCTIONS, seed, seedJobHunt, stillMockFallback } from "./seed";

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

const SEED_ENV_KEYS = [
  "SIGHTFORM_SETUP_MODE",
  "SEED_OWNER_EMAIL",
  "SEED_OWNER_PASSWORD",
  "SEED_VIEWER_EMAIL",
  "SEED_VIEWER_PASSWORD",
  "SEED_JOB_HUNT",
  "SEED_ORG_NAME",
] as const;

const SHOWCASE_AGENTS = ["Job scout", "Outreach drafter", "Resume tailor"];

async function withSeedEnv(values: Partial<Record<(typeof SEED_ENV_KEYS)[number], string>>, body: () => Promise<void>) {
  const previous = SEED_ENV_KEYS.map((key) => [key, process.env[key]] as const);
  for (const key of SEED_ENV_KEYS) delete process.env[key];
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) process.env[key] = value;
  }
  try {
    await body();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

describe("setup mode seed", () => {
  it("leaves users without the dev owner and does not seed showcase agents", async () => {
    await withSeedEnv(
      {
        SIGHTFORM_SETUP_MODE: "1",
        SEED_OWNER_EMAIL: DEV_OWNER_EMAIL,
        SEED_OWNER_PASSWORD: "owner-dev-password",
        SEED_VIEWER_EMAIL: "viewer@sightform.local",
        SEED_VIEWER_PASSWORD: "viewer-dev-password",
        SEED_JOB_HUNT: "1",
      },
      async () => {
        const store = createMemoryStore();
        await seed(store);
        await seed(store);
        expect(await store.users.list()).toEqual([]);
        expect(await store.users.findByEmail(DEV_OWNER_EMAIL)).toBeNull();
        expect(await store.users.verifyPassword(DEV_OWNER_EMAIL, "owner-dev-password")).toBeNull();
        expect((await store.agents.list()).map((agent) => agent.name)).toEqual([]);
        expect((await store.org.get())?.name).toBe("Sightform");
        expect((await store.connectors.get("mock"))?.url).toBe("mock://local");
        expect((await store.connectors.get("web"))?.kind).toBe("web");
      },
    );
  });

  it("does not recreate the dev owner after that user is removed", async () => {
    await withSeedEnv(
      {
        SIGHTFORM_SETUP_MODE: "1",
        SEED_OWNER_EMAIL: DEV_OWNER_EMAIL,
        SEED_OWNER_PASSWORD: "owner-dev-password",
        SEED_JOB_HUNT: "1",
      },
      async () => {
        const store = createMemoryStore();
        const owner = await store.users.create({ email: DEV_OWNER_EMAIL, role: "owner", password: "owner-dev-password" });
        expect(await store.users.remove(owner.id)).toBe(true);
        await seed(store);
        expect(await store.users.findByEmail(DEV_OWNER_EMAIL)).toBeNull();
        expect(await store.users.list()).toEqual([]);
        expect((await store.agents.list()).map((agent) => agent.name)).toEqual([]);
      },
    );
  });

  it("does not rewrite showcase agents that are already stored", async () => {
    await withSeedEnv({ SIGHTFORM_SETUP_MODE: "1", SEED_JOB_HUNT: "1" }, async () => {
      const store = createMemoryStore();
      await store.agents.create({
        name: "Job scout",
        instructions: "Owner wording.",
        model: { provider: "mock", model: "mock-small" },
        tools: [{ connectorId: "mock", tool: "lookup_note" }],
        triggers: [{ kind: "manual" }],
        limits: { maxSteps: 4, maxUsdPerRun: 1, maxUsdPerDay: 25 },
        status: "active",
      });
      await seed(store);
      const agents = await store.agents.list();
      expect(agents.map((agent) => agent.name)).toEqual(["Job scout"]);
      expect(agents[0]?.instructions).toBe("Owner wording.");
    });
  });

  it("dev mode still creates the owner and showcase agents", async () => {
    await withSeedEnv(
      {
        SEED_OWNER_EMAIL: DEV_OWNER_EMAIL,
        SEED_OWNER_PASSWORD: "owner-dev-password",
        SEED_VIEWER_EMAIL: "viewer@sightform.local",
        SEED_VIEWER_PASSWORD: "viewer-dev-password",
        SEED_JOB_HUNT: "1",
      },
      async () => {
        const store = createMemoryStore();
        await seed(store);
        await seed(store);
        const emails = (await store.users.list()).map((user) => user.email).sort();
        expect(emails).toEqual([DEV_OWNER_EMAIL, "viewer@sightform.local"]);
        expect(await store.users.verifyPassword(DEV_OWNER_EMAIL, "owner-dev-password")).toMatchObject({ email: DEV_OWNER_EMAIL, role: "owner" });
        expect((await store.agents.list()).map((agent) => agent.name).sort()).toEqual(SHOWCASE_AGENTS);
      },
    );
  });

  it("dev mode recreates a missing owner and skips showcase agents unless SEED_JOB_HUNT=1", async () => {
    await withSeedEnv({}, async () => {
      const store = createMemoryStore();
      await seed(store);
      const owner = await store.users.findByEmail(DEV_OWNER_EMAIL);
      expect(owner?.role).toBe("owner");
      expect(await store.users.verifyPassword(DEV_OWNER_EMAIL, "owner-dev-password")).not.toBeNull();
      expect(await store.agents.list()).toEqual([]);
      expect(await store.users.remove(owner!.id)).toBe(true);
      await seed(store);
      expect((await store.users.list()).map((user) => user.email)).toEqual([DEV_OWNER_EMAIL]);
      expect(await store.users.verifyPassword(DEV_OWNER_EMAIL, "owner-dev-password")).not.toBeNull();
    });
  });
});

function freshAgents(agents: { name: string; tools: { connectorId: string; tool: string; mode?: string }[] }[], name: string) {
  return agents.find((agent) => agent.name === name)?.tools;
}
