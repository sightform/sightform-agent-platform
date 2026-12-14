import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { createMemoryStore } from "@/db/memory-store";
import { createPostgresStore, type OpenStore } from "@/db/postgres-store";
import type { Store } from "@/seams/store";

const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (closers.length) await closers.pop()?.();
});

async function openMemory(): Promise<Store> {
  return createMemoryStore();
}

async function openPostgres(): Promise<Store> {
  const dir = await mkdtemp(join(tmpdir(), "sf-store-"));
  const opened: OpenStore = await createPostgresStore(`pglite:${dir}`);
  closers.push(async () => {
    await opened.close();
    await rm(dir, { recursive: true, force: true });
  });
  return opened.store;
}

describe.each([
  ["memory", openMemory],
  ["postgres", openPostgres],
])("Store %s", (_name, open) => {
  it("verifies passwords and keeps hashes off the user object", async () => {
    const store = await open();
    const user = await store.users.create({ email: "a@example.com", role: "builder", password: "s3cret-password" });
    expect(user).not.toHaveProperty("passwordHash");
    expect(await store.users.verifyPassword("a@example.com", "s3cret-password")).toMatchObject({ id: user.id, role: "builder" });
    expect(await store.users.verifyPassword("a@example.com", "wrong")).toBeNull();
  });

  it("claims a queued run once and sums today's spend", async () => {
    const store = await open();
    await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: false });
    const agent = await store.agents.create({
      name: "Scout",
      instructions: "Look.",
      model: { provider: "mock", model: "mock-small" },
      limits: { maxSteps: 4, maxUsdPerRun: 1, maxUsdPerDay: 25 },
    });
    expect(agent.triggers).toEqual([{ kind: "manual" }]);
    expect(agent.approval.default).toBe("auto-reads");
    const run = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "Go" });
    const claimed = await store.runs.claim(run.id);
    expect(claimed?.status).toBe("running");
    expect(await store.runs.claim(run.id)).toBeNull();
    await store.runs.update(run.id, { status: "waiting_approval" });
    const resumed = await store.runs.claim(run.id);
    expect(resumed?.status).toBe("running");
    expect(await store.runs.claim(run.id)).toBeNull();
    const now = new Date();
    await store.runs.appendStep(run.id, {
      kind: "llm",
      model: agent.model,
      tokensIn: 3,
      tokensOut: 4,
      costUsd: 0.25,
      text: "ok",
      ms: 12,
      startedAt: now,
      endedAt: now,
    });
    await store.runs.update(run.id, { status: "succeeded", costUsd: 0.25, endedAt: now, output: "ok" });
    expect(await store.runs.claim(run.id)).toBeNull();
    const steps = await store.runs.steps(run.id);
    expect(steps).toHaveLength(1);
    expect(steps[0]?.kind).toBe("llm");
    expect(await store.runs.spendToday(agent.id)).toBeCloseTo(0.25);
    expect(await store.runs.countToday()).toBe(1);
    expect((await store.org.get())?.name).toBe("Sightform");
  });

  it("saves a connector and an approval decision", async () => {
    const store = await open();
    const { MOCK_CONNECTOR } = await import("@/mcp/mock-server");
    await store.connectors.save(MOCK_CONNECTOR);
    expect((await store.connectors.get("mock"))?.url).toBe("mock://local");
    const agent = await store.agents.create({
      name: "Granted",
      instructions: "Use tools.",
      model: { provider: "mock", model: "mock-small" },
      tools: [{ connectorId: "mock", tool: "lookup_note" }],
      limits: { maxSteps: 4, maxUsdPerRun: 1, maxUsdPerDay: 25 },
    });
    expect(agent.tools).toEqual([{ connectorId: "mock", tool: "lookup_note" }]);
    const run = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "Go" });
    const approval = await store.approvals.create({
      runId: run.id,
      stepId: "step",
      connectorId: "mock",
      tool: "send_note",
      args: { to: "ops@example.com" },
      reason: "send needs approval",
    });
    expect(approval.status).toBe("pending");
    const decided = await store.approvals.decide(approval.id, { status: "approved", userId: "owner" });
    expect(decided.status).toBe("approved");
    expect((await store.approvals.forRun(run.id))[0]?.tool).toBe("send_note");
  });

  it("lists the inbox as pending until someone decides", async () => {
    const store = await open();
    const agent = await store.agents.create({
      name: "Inbox",
      instructions: "Wait.",
      model: { provider: "mock", model: "mock-small" },
      limits: { maxSteps: 4, maxUsdPerRun: 1, maxUsdPerDay: 25 },
    });
    const run = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "Go" });
    const approval = await store.approvals.create({
      runId: run.id,
      stepId: "step",
      connectorId: "mock",
      tool: "send_note",
      args: { to: "ops@example.com" },
      reason: "send needs approval",
    });
    expect((await store.approvals.pending()).map((item) => item.id)).toEqual([approval.id]);
    expect(await store.approvals.get(approval.id)).toMatchObject({ status: "pending", tool: "send_note" });
    await store.approvals.decide(approval.id, { status: "approved", userId: "owner", comment: "ok" });
    expect(await store.approvals.pending()).toEqual([]);
    const decided = (await store.approvals.list()).find((item) => item.id === approval.id);
    expect(decided?.comment).toBe("ok");
    expect(decided?.decidedBy).toBe("owner");
    const org = await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: true });
    expect((await store.org.get())?.paused).toBe(true);
    expect(org.paused).toBe(true);
  });
});

describe("M2 approval migration", () => {
  it("backfills created_at on existing rows and then requires it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sf-m2-"));
    const lite = new PGlite(dir);
    await lite.exec(`
      CREATE TABLE approvals (
        id text PRIMARY KEY,
        run_id text NOT NULL,
        step_id text NOT NULL,
        connector_id text NOT NULL,
        tool text NOT NULL,
        args jsonb NOT NULL,
        reason text NOT NULL,
        status text NOT NULL,
        decided_by text,
        decided_at timestamptz,
        comment text,
        expires_at timestamptz NOT NULL
      )
    `);
    await lite.exec(`
      INSERT INTO approvals (id, run_id, step_id, connector_id, tool, args, reason, status, decided_at, expires_at)
      VALUES
        ('decided', 'run-1', 'step', 'mock', 'send_note', '{}', 'send needs approval', 'approved', '2026-01-02T03:04:05Z', '2026-01-03T00:00:00Z'),
        ('open', 'run-2', 'step', 'mock', 'send_note', '{}', 'send needs approval', 'pending', NULL, '2026-04-05T06:07:08Z')
    `);
    await lite.close();

    const opened = await createPostgresStore(`pglite:${dir}`);
    const rows = await opened.store.approvals.list();
    expect(rows.find((row) => row.id === "decided")?.createdAt.toISOString()).toBe("2026-01-02T03:04:05.000Z");
    expect(rows.find((row) => row.id === "open")?.createdAt.toISOString()).toBe("2026-04-04T06:07:08.000Z");
    await opened.close();

    const again = await createPostgresStore(`pglite:${dir}`);
    closers.push(async () => {
      await again.close();
      await rm(dir, { recursive: true, force: true });
    });
    const migrated = await again.store.approvals.list();
    expect(migrated).toHaveLength(2);
    expect(migrated.every((row) => row.createdAt instanceof Date && !Number.isNaN(row.createdAt.getTime()))).toBe(true);
  });

  it("corrects a pending approval whose created_at was copied from expires_at", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sf-m2-fixed-"));
    const lite = new PGlite(dir);
    await lite.exec(`
      CREATE TABLE runs (
        id text PRIMARY KEY,
        agent_id text NOT NULL,
        agent_version integer NOT NULL,
        trigger text NOT NULL,
        input text NOT NULL,
        output text,
        status text NOT NULL,
        started_at timestamptz NOT NULL,
        ended_at timestamptz,
        cost_usd double precision NOT NULL,
        tokens_in integer NOT NULL,
        tokens_out integer NOT NULL,
        trace_id text NOT NULL,
        error text
      )
    `);
    await lite.exec(`
      INSERT INTO runs (id, agent_id, agent_version, trigger, input, status, started_at, cost_usd, tokens_in, tokens_out, trace_id)
      VALUES ('run-9', 'agent', 1, 'manual', 'Go', 'waiting_approval', '2026-03-01T08:00:00Z', 0, 0, 0, '')
    `);
    await lite.exec(`
      CREATE TABLE approvals (
        id text PRIMARY KEY,
        run_id text NOT NULL,
        step_id text NOT NULL,
        connector_id text NOT NULL,
        tool text NOT NULL,
        args jsonb NOT NULL,
        reason text NOT NULL,
        status text NOT NULL,
        decided_by text,
        decided_at timestamptz,
        comment text,
        created_at timestamptz,
        expires_at timestamptz NOT NULL
      )
    `);
    await lite.exec(`
      INSERT INTO approvals (id, run_id, step_id, connector_id, tool, args, reason, status, created_at, expires_at)
      VALUES ('pending', 'run-9', 'step', 'mock', 'send_note', '{}', 'send needs approval', 'pending', '2026-03-02T08:00:00Z', '2026-03-02T08:00:00Z')
    `);
    await lite.close();
    const opened = await createPostgresStore(`pglite:${dir}`);
    closers.push(async () => {
      await opened.close();
      await rm(dir, { recursive: true, force: true });
    });
    const row = (await opened.store.approvals.list()).find((item) => item.id === "pending");
    expect(row?.createdAt.toISOString()).toBe("2026-03-01T08:00:00.000Z");
  });

  it("corrects a pending approval whose created_at is in the future", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sf-m2-future-"));
    const lite = new PGlite(dir);
    await lite.exec(`
      CREATE TABLE runs (
        id text PRIMARY KEY,
        agent_id text NOT NULL,
        agent_version integer NOT NULL,
        trigger text NOT NULL,
        input text NOT NULL,
        output text,
        status text NOT NULL,
        started_at timestamptz NOT NULL,
        ended_at timestamptz,
        cost_usd double precision NOT NULL,
        tokens_in integer NOT NULL,
        tokens_out integer NOT NULL,
        trace_id text NOT NULL,
        error text
      )
    `);
    await lite.exec(`
      INSERT INTO runs (id, agent_id, agent_version, trigger, input, status, started_at, cost_usd, tokens_in, tokens_out, trace_id)
      VALUES ('run-future', 'agent', 1, 'manual', 'Go', 'waiting_approval', '2026-02-02T09:00:00Z', 0, 0, 0, '')
    `);
    await lite.exec(`
      CREATE TABLE approvals (
        id text PRIMARY KEY,
        run_id text NOT NULL,
        step_id text NOT NULL,
        connector_id text NOT NULL,
        tool text NOT NULL,
        args jsonb NOT NULL,
        reason text NOT NULL,
        status text NOT NULL,
        decided_by text,
        decided_at timestamptz,
        comment text,
        created_at timestamptz,
        expires_at timestamptz NOT NULL
      )
    `);
    await lite.exec(`
      INSERT INTO approvals (id, run_id, step_id, connector_id, tool, args, reason, status, created_at, expires_at)
      VALUES ('future', 'run-future', 'step', 'mock', 'send_note', '{}', 'send needs approval', 'pending', '2099-01-01T00:00:00Z', '2099-01-02T00:00:00Z')
    `);
    await lite.close();
    const opened = await createPostgresStore(`pglite:${dir}`);
    closers.push(async () => {
      await opened.close();
      await rm(dir, { recursive: true, force: true });
    });
    const row = (await opened.store.approvals.list()).find((item) => item.id === "future");
    expect(row?.createdAt.toISOString()).toBe("2026-02-02T09:00:00.000Z");
  });

  it("backfills version 1 and pins existing runs to it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sf-version-backfill-"));
    const lite = new PGlite(dir);
    await lite.exec(`
      CREATE TABLE agents (
        id text PRIMARY KEY,
        name text NOT NULL,
        description text NOT NULL,
        instructions text NOT NULL,
        model_provider text NOT NULL,
        model_name text NOT NULL,
        tool_grants jsonb NOT NULL,
        triggers jsonb NOT NULL,
        approval_policy jsonb NOT NULL,
        max_steps integer NOT NULL,
        max_usd_per_run double precision NOT NULL,
        max_usd_per_day double precision NOT NULL,
        status text NOT NULL,
        version integer NOT NULL,
        created_at timestamptz NOT NULL,
        updated_at timestamptz NOT NULL
      )
    `);
    await lite.exec(`
      INSERT INTO agents (
        id, name, description, instructions, model_provider, model_name, tool_grants, triggers, approval_policy,
        max_steps, max_usd_per_run, max_usd_per_day, status, version, created_at, updated_at
      ) VALUES (
        'agent-old', 'Scout', '', 'OLD-INSTRUCTIONS', 'mock', 'mock-small', '[]', '[{"kind":"manual"}]',
        '{"default":"auto-reads","overrides":{},"expiresAfterHours":24}',
        8, 1, 25, 'active', 1, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'
      )
    `);
    await lite.exec(`
      CREATE TABLE runs (
        id text PRIMARY KEY,
        agent_id text NOT NULL,
        agent_version integer NOT NULL,
        trigger text NOT NULL,
        input text NOT NULL,
        output text,
        status text NOT NULL,
        started_at timestamptz NOT NULL,
        ended_at timestamptz,
        cost_usd double precision NOT NULL,
        tokens_in integer NOT NULL,
        tokens_out integer NOT NULL,
        trace_id text NOT NULL,
        error text
      )
    `);
    await lite.exec(`
      INSERT INTO runs (id, agent_id, agent_version, trigger, input, status, started_at, cost_usd, tokens_in, tokens_out, trace_id)
      VALUES ('run-old', 'agent-old', 1, 'manual', 'Go', 'succeeded', '2026-01-03T00:00:00Z', 0, 0, 0, 'abc')
    `);
    await lite.close();
    const opened = await createPostgresStore(`pglite:${dir}`);
    closers.push(async () => {
      await opened.close();
      await rm(dir, { recursive: true, force: true });
    });
    const agent = await opened.store.agents.get("agent-old");
    const versions = await opened.store.versions.forAgent("agent-old");
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ version: 1, instructions: "OLD-INSTRUCTIONS", id: "agent-old-v1" });
    expect(agent?.publishedVersionId).toBe("agent-old-v1");
    const run = await opened.store.runs.get("run-old");
    expect(run?.agentVersionId).toBe("agent-old-v1");
    expect(run?.agentVersion).toBe(1);
  });
});
