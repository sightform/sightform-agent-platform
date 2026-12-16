import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { and, asc, desc, eq, gte, inArray, lt, ne } from "drizzle-orm";
import { drizzle as drizzlePg, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { Pool } from "pg";
import { hashPassword, verifyPassword } from "@/domain/password";
import { DEFAULT_APPROVAL } from "@/domain/types";
import type { Agent, AgentVersion, Approval, Connector, Org, Role, Run, RunStatus, RunTrigger, SettingsChange, Step, StepDraft, ToolCall, User } from "@/domain/types";
import type { NewAgent, NewRun, RunPatch, Store } from "@/seams/store";
import { SCHEMA_SQL, agentVersionsTable, agentsTable, approvalsTable, connectorsTable, orgTable, runsTable, secretBlobsTable, settingsChangesTable, stepsTable, usersTable, webhookReceiptsTable } from "./schema";
import { redactValue } from "@/gateway/redact";
import { snapshotAgent } from "./version-snapshot";

type DB = NodePgDatabase<typeof import("./schema")>;

export interface OpenStore {
  store: Store;
  close: () => Promise<void>;
}

export function isPostgresUrl(url: string): boolean {
  return url.startsWith("postgres://") || url.startsWith("postgresql://");
}

export async function createPostgresStore(databaseUrl: string): Promise<OpenStore> {
  let pool: Pool | null = null;
  let lite: PGlite | null = null;
  let db: DB;

  if (isPostgresUrl(databaseUrl)) {
    pool = new Pool({ connectionString: databaseUrl });
    db = drizzlePg(pool);
    for (const statement of SCHEMA_SQL) await pool.query(statement);
  } else {
    const dataPath = path.resolve(/*turbopackIgnore: true*/ databaseUrl.replace(/^pglite:/, "") || ".data/sightform");
    mkdirSync(dataPath, { recursive: true });
    lite = new PGlite(dataPath);
    for (const statement of SCHEMA_SQL) await lite.exec(statement);
    db = drizzlePglite(lite) as unknown as DB;
  }

  const store = buildStore(db);
  return {
    store,
    async close() {
      await pool?.end();
      await lite?.close();
    },
  };
}

function buildStore(db: DB): Store {
  return {
    id: "postgres",
    org: {
      async get() {
        const [row] = await db.select().from(orgTable).limit(1);
        return row ? orgFrom(row) : null;
      },
      async save(org) {
        const [existing] = await db.select().from(orgTable).limit(1);
        const row = orgRow(org);
        if (existing) {
          await db.update(orgTable).set(row).where(eq(orgTable.id, existing.id));
        } else {
          await db.insert(orgTable).values({ id: "default", ...row });
        }
        return org;
      },
    },
    users: {
      async get(id) {
        const [row] = await db.select().from(usersTable).where(eq(usersTable.id, id)).limit(1);
        return row ? toUser(row) : null;
      },
      async list() {
        const rows = await db.select().from(usersTable);
        return rows.map(toUser);
      },
      async findByEmail(email) {
        const [row] = await db.select().from(usersTable).where(eq(usersTable.email, normalizeEmail(email))).limit(1);
        return row ? toUser(row) : null;
      },
      async create(input) {
        const email = normalizeEmail(input.email);
        const [existing] = await db.select().from(usersTable).where(eq(usersTable.email, email)).limit(1);
        if (existing) throw new Error("Email already exists");
        const row = {
          id: randomUUID(),
          email,
          role: input.role,
          passwordHash: hashPassword(input.password),
          createdAt: new Date(),
        };
        await db.insert(usersTable).values(row);
        return toUser(row);
      },
      async setRole(id, role) {
        const [row] = await db.update(usersTable).set({ role }).where(eq(usersTable.id, id)).returning();
        if (!row) throw new Error(`User ${id} not found`);
        return toUser(row);
      },
      async remove(id) {
        const rows = await db.delete(usersTable).where(eq(usersTable.id, id)).returning({ id: usersTable.id });
        return rows.length > 0;
      },
      async verifyPassword(email, password) {
        const [row] = await db.select().from(usersTable).where(eq(usersTable.email, normalizeEmail(email))).limit(1);
        if (!row || !verifyPassword(password, row.passwordHash)) return null;
        return toUser(row);
      },
    },
    agents: {
      async list() {
        const rows = await db.select().from(agentsTable).orderBy(desc(agentsTable.updatedAt));
        return rows.map(toAgent);
      },
      async get(id) {
        const [row] = await db.select().from(agentsTable).where(eq(agentsTable.id, id)).limit(1);
        return row ? toAgent(row) : null;
      },
      async create(input) {
        const now = new Date();
        const row = {
          id: randomUUID(),
          name: input.name,
          description: input.description ?? "",
          instructions: input.instructions,
          modelProvider: input.model.provider,
          modelName: input.model.model,
          toolGrants: input.tools ?? [],
          triggers: input.triggers ?? [{ kind: "manual" }],
          approvalPolicy: DEFAULT_APPROVAL,
          maxSteps: input.limits.maxSteps,
          maxUsdPerRun: input.limits.maxUsdPerRun,
          maxUsdPerDay: input.limits.maxUsdPerDay,
          maxOutputTokens: input.limits.maxOutputTokens ?? null,
          concurrency: input.limits.concurrency ?? 1,
          status: input.status ?? "active",
          version: 0,
          publishedVersionId: null,
          createdAt: now,
          updatedAt: now,
        };
        await db.insert(agentsTable).values(row);
        const agent = toAgent(row);
        if (agent.status === "draft") return agent;
        return publishVersion(db, agent, 1, now, agent.status);
      },
      async update(id, patch) {
        const current = await this.get(id);
        if (!current) throw new Error(`Agent ${id} not found`);
        const next: Agent = {
          ...current,
          ...patch,
          limits: patch.limits ?? current.limits,
          model: patch.model ?? current.model,
          updatedAt: new Date(),
        };
        await db
          .update(agentsTable)
          .set({
            name: next.name,
            description: next.description,
            instructions: next.instructions,
            modelProvider: next.model.provider,
            modelName: next.model.model,
            maxSteps: next.limits.maxSteps,
            maxUsdPerRun: next.limits.maxUsdPerRun,
            maxUsdPerDay: next.limits.maxUsdPerDay,
            maxOutputTokens: next.limits.maxOutputTokens ?? null,
            concurrency: next.limits.concurrency ?? 1,
            status: next.status,
            toolGrants: next.tools,
            triggers: next.triggers,
            updatedAt: next.updatedAt,
          })
          .where(eq(agentsTable.id, id));
        return next;
      },
      async activate(id) {
        const current = await this.get(id);
        if (!current) throw new Error(`Agent ${id} not found`);
        const existing = await db.select({ version: agentVersionsTable.version }).from(agentVersionsTable).where(eq(agentVersionsTable.agentId, id));
        const nextNumber = existing.reduce((max, row) => Math.max(max, row.version), 0) + 1;
        return publishVersion(db, current, nextNumber, new Date(), "active");
      },
      async snapshotDraft(id) {
        const current = await this.get(id);
        if (!current) throw new Error(`Agent ${id} not found`);
        const existing = await db.select({ version: agentVersionsTable.version }).from(agentVersionsTable).where(eq(agentVersionsTable.agentId, id));
        const nextNumber = existing.reduce((max, row) => Math.max(max, row.version), 0) + 1;
        const snapshot = snapshotAgent(current, nextNumber, new Date());
        await db.insert(agentVersionsTable).values(versionRow(snapshot));
        return snapshot;
      },
      async delete(id) {
        const [existing] = await db.select({ id: agentsTable.id }).from(agentsTable).where(eq(agentsTable.id, id)).limit(1);
        if (!existing) return false;
        await db.delete(agentsTable).where(eq(agentsTable.id, id));
        return true;
      },
    },
    runs: {
      async list(agentId) {
        const rows = agentId
          ? await db.select().from(runsTable).where(eq(runsTable.agentId, agentId)).orderBy(desc(runsTable.startedAt))
          : await db.select().from(runsTable).orderBy(desc(runsTable.startedAt));
        return rows.map(toRun);
      },
      async get(id) {
        const [row] = await db.select().from(runsTable).where(eq(runsTable.id, id)).limit(1);
        return row ? toRun(row) : null;
      },
      async create(input: NewRun) {
        const agent = await db.select().from(agentsTable).where(eq(agentsTable.id, input.agentId)).limit(1);
        const published = agent[0];
        const row = {
          id: randomUUID(),
          agentId: input.agentId,
          agentVersion: input.agentVersion || published?.version || 1,
          agentVersionId: input.agentVersionId ?? published?.publishedVersionId ?? null,
          trigger: input.trigger,
          isTest: input.isTest ?? false,
          tainted: false,
          taintSources: [],
          untrustedNonce: null,
          input: input.input,
          output: null,
          status: "queued",
          startedAt: new Date(),
          endedAt: null,
          costUsd: 0,
          tokensIn: 0,
          tokensOut: 0,
          traceId: "",
          error: null,
        };
        await db.insert(runsTable).values(row);
        return toRun(row);
      },
      async claim(id) {
        const claimed = await db
          .update(runsTable)
          .set({ status: "running", startedAt: new Date() })
          .where(and(eq(runsTable.id, id), eq(runsTable.status, "queued")))
          .returning();
        if (claimed[0]) return toRun(claimed[0]);
        const resumed = await db
          .update(runsTable)
          .set({ status: "running" })
          .where(and(eq(runsTable.id, id), eq(runsTable.status, "waiting_approval")))
          .returning();
        if (resumed[0]) return toRun(resumed[0]);
        return null;
      },
      async update(id, patch: RunPatch) {
        const current = await this.get(id);
        if (!current) throw new Error(`Run ${id} not found`);
        const next = apply(current, redactValue(patch));
        await db
          .update(runsTable)
          .set({
            status: next.status,
            output: next.output ?? null,
            endedAt: next.endedAt ?? null,
            costUsd: next.costUsd,
            tokensIn: next.tokensIn,
            tokensOut: next.tokensOut,
            traceId: next.traceId,
            error: next.error ?? null,
            startedAt: next.startedAt,
            tainted: next.tainted ?? false,
            taintSources: next.taintSources ?? [],
            untrustedNonce: next.untrustedNonce ?? null,
          })
          .where(eq(runsTable.id, id));
        return next;
      },
      async appendStep(runId, draft) {
        const safe = redactValue(draft);
        const existing = await db.select({ idx: stepsTable.idx }).from(stepsTable).where(eq(stepsTable.runId, runId));
        const idx = existing.length;
        const row = {
          id: randomUUID(),
          runId,
          idx,
          kind: draft.kind,
          payload: payloadOf(safe),
          startedAt: draft.startedAt,
          endedAt: draft.endedAt,
        };
        await db.insert(stepsTable).values(row);
        return stepFrom(row);
      },
      async updateStep(id, call: ToolCall) {
        const [row] = await db.select().from(stepsTable).where(eq(stepsTable.id, id));
        if (!row || row.kind !== "tool") throw new Error(`Step ${id} not found`);
        const endedAt = new Date();
        const payload = { ...(row.payload as Record<string, unknown>), call: redactValue(call) };
        await db.update(stepsTable).set({ payload, endedAt }).where(eq(stepsTable.id, id));
        return stepFrom({ ...row, payload, endedAt });
      },
      async steps(runId) {
        const rows = await db.select().from(stepsTable).where(eq(stepsTable.runId, runId)).orderBy(asc(stepsTable.idx));
        return rows.map(stepFrom);
      },
      async spendToday(agentId) {
        const rows = await todayRuns(db, agentId);
        return rows.reduce((sum, run) => sum + run.costUsd, 0);
      },
      async countToday(agentId) {
        const rows = await todayRuns(db, agentId);
        return rows.length;
      },
      async purgeBefore(cutoff) {
        const old = await db
          .select({ id: runsTable.id })
          .from(runsTable)
          .where(and(lt(runsTable.startedAt, cutoff), ne(runsTable.status, "waiting_approval")));
        const ids = old.map((row) => row.id);
        if (ids.length === 0) return 0;
        await db.delete(stepsTable).where(inArray(stepsTable.runId, ids));
        await db.delete(approvalsTable).where(inArray(approvalsTable.runId, ids));
        await db.delete(runsTable).where(inArray(runsTable.id, ids));
        return ids.length;
      },
    },
    settingsChanges: {
      async list() {
        const rows = await db.select().from(settingsChangesTable).orderBy(desc(settingsChangesTable.at));
        return rows.map(toSettingsChange);
      },
      async record(input) {
        const row = {
          id: randomUUID(),
          userId: input.userId,
          at: input.at ?? new Date(),
          field: input.field,
          oldValue: input.oldValue,
          newValue: input.newValue,
        };
        await db.insert(settingsChangesTable).values(row);
        return toSettingsChange(row);
      },
    },
    connectors: {
      async list() {
        const rows = await db.select().from(connectorsTable);
        return rows.map(toConnector);
      },
      async get(id) {
        const [row] = await db.select().from(connectorsTable).where(eq(connectorsTable.id, id)).limit(1);
        return row ? toConnector(row) : null;
      },
      async save(connector) {
        const [existing] = await db.select().from(connectorsTable).where(eq(connectorsTable.id, connector.id)).limit(1);
        const row = {
          id: connector.id,
          name: connector.name,
          url: connector.url,
          kind: connector.kind ?? "mcp",
          authSecretKey: connector.authSecret?.key ?? null,
          authType: connector.authType ?? "none",
          oauth: connector.oauth ?? null,
          tools: connector.tools,
          status: connector.status,
          statusMessage: connector.statusMessage ?? null,
          lastSyncAt: connector.lastSyncAt ?? null,
        };
        if (existing) await db.update(connectorsTable).set(row).where(eq(connectorsTable.id, connector.id));
        else await db.insert(connectorsTable).values(row);
        return connector;
      },
    },
    approvals: {
      async create(input) {
        const row = {
          id: randomUUID(),
          runId: input.runId,
          stepId: input.stepId,
          connectorId: input.connectorId,
          tool: input.tool,
          args: input.args ?? {},
          reason: input.reason,
          status: "pending",
          decidedBy: null,
          decidedAt: null,
          comment: input.comment ?? null,
          createdAt: input.createdAt ?? new Date(),
          expiresAt: input.expiresAt ?? new Date(Date.now() + 24 * 60 * 60 * 1000),
        };
        await db.insert(approvalsTable).values(row);
        return toApproval(row);
      },
      async forRun(runId) {
        const rows = await db.select().from(approvalsTable).where(eq(approvalsTable.runId, runId));
        return rows.map(toApproval);
      },
      async list() {
        const rows = await db.select().from(approvalsTable);
        return rows.map(toApproval);
      },
      async pending() {
        const rows = await db.select().from(approvalsTable).where(eq(approvalsTable.status, "pending"));
        return rows.map(toApproval);
      },
      async get(id) {
        const [row] = await db.select().from(approvalsTable).where(eq(approvalsTable.id, id)).limit(1);
        return row ? toApproval(row) : null;
      },
      async decide(id, decision) {
        const [current] = await db.select().from(approvalsTable).where(eq(approvalsTable.id, id)).limit(1);
        if (!current) throw new Error(`Approval ${id} not found`);
        const decidedAt = new Date();
        const comment = decision.comment !== undefined ? decision.comment : current.comment;
        await db
          .update(approvalsTable)
          .set({ status: decision.status, decidedBy: decision.userId ?? current.decidedBy, decidedAt, comment })
          .where(eq(approvalsTable.id, id));
        return toApproval({ ...current, status: decision.status, decidedBy: decision.userId ?? current.decidedBy, decidedAt, comment });
      },
    },
    versions: {
      async get(id) {
        const [row] = await db.select().from(agentVersionsTable).where(eq(agentVersionsTable.id, id)).limit(1);
        return row ? toVersion(row) : null;
      },
      async forAgent(agentId) {
        const rows = await db.select().from(agentVersionsTable).where(eq(agentVersionsTable.agentId, agentId)).orderBy(asc(agentVersionsTable.version));
        return rows.map(toVersion);
      },
    },
    secretBlobs: {
      async get(key) {
        const [row] = await db.select().from(secretBlobsTable).where(eq(secretBlobsTable.key, key)).limit(1);
        return row?.ciphertext ?? null;
      },
      async set(key, ciphertext) {
        const [existing] = await db.select({ key: secretBlobsTable.key }).from(secretBlobsTable).where(eq(secretBlobsTable.key, key)).limit(1);
        if (existing) await db.update(secretBlobsTable).set({ ciphertext, updatedAt: new Date() }).where(eq(secretBlobsTable.key, key));
        else await db.insert(secretBlobsTable).values({ key, ciphertext, updatedAt: new Date() });
      },
      async delete(key) {
        await db.delete(secretBlobsTable).where(eq(secretBlobsTable.key, key));
      },
    },
    webhooks: {
      async claim(agentId, signature, seenAt) {
        const [existing] = await db
          .select({ id: webhookReceiptsTable.id })
          .from(webhookReceiptsTable)
          .where(and(eq(webhookReceiptsTable.agentId, agentId), eq(webhookReceiptsTable.signature, signature)))
          .limit(1);
        if (existing) return false;
        await db.insert(webhookReceiptsTable).values({ id: randomUUID(), agentId, signature, seenAt });
        return true;
      },
    },
  };
}

async function todayRuns(db: DB, agentId?: string) {
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  const day = agentId ? and(gte(runsTable.startedAt, start), eq(runsTable.agentId, agentId)) : gte(runsTable.startedAt, start);
  const where = and(day, eq(runsTable.isTest, false));
  return db.select().from(runsTable).where(where);
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function toUser(row: { id: string; email: string; role: Role; createdAt: Date }): User {
  return { id: row.id, email: row.email, role: row.role, createdAt: row.createdAt };
}

function orgFrom(row: typeof orgTable.$inferSelect): Org {
  return {
    name: row.name,
    dailyCapUsd: row.dailyCapUsd,
    defaultRunCapUsd: row.defaultRunCapUsd,
    traceRetentionDays: row.traceRetentionDays,
    paused: row.paused,
    defaultModel: row.defaultModel || undefined,
    allowedModels: row.allowedModels ?? [],
    otlpEndpoint: row.otlpEndpoint || undefined,
  };
}

function orgRow(org: Org) {
  return {
    name: org.name,
    dailyCapUsd: org.dailyCapUsd,
    defaultRunCapUsd: org.defaultRunCapUsd,
    traceRetentionDays: org.traceRetentionDays,
    paused: org.paused,
    defaultModel: org.defaultModel ?? "",
    allowedModels: org.allowedModels ?? [],
    otlpEndpoint: org.otlpEndpoint ?? "",
  };
}

function toSettingsChange(row: typeof settingsChangesTable.$inferSelect): SettingsChange {
  return { id: row.id, userId: row.userId, at: row.at, field: row.field, oldValue: row.oldValue, newValue: row.newValue };
}

function versionRow(snapshot: AgentVersion) {
  return {
    id: snapshot.id,
    agentId: snapshot.agentId,
    version: snapshot.version,
    instructions: snapshot.instructions,
    modelProvider: snapshot.model.provider,
    modelName: snapshot.model.model,
    toolGrants: snapshot.tools,
    triggers: snapshot.triggers,
    approvalPolicy: snapshot.approval,
    maxSteps: snapshot.limits.maxSteps,
    maxUsdPerRun: snapshot.limits.maxUsdPerRun,
    maxUsdPerDay: snapshot.limits.maxUsdPerDay,
    maxOutputTokens: snapshot.limits.maxOutputTokens ?? null,
    concurrency: snapshot.limits.concurrency ?? 1,
    createdAt: snapshot.createdAt,
  };
}

function toAgent(row: typeof agentsTable.$inferSelect): Agent {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    instructions: row.instructions,
    model: { provider: row.modelProvider, model: row.modelName },
    tools: row.toolGrants,
    triggers: row.triggers,
    approval: row.approvalPolicy,
    limits: { maxSteps: row.maxSteps, maxUsdPerRun: row.maxUsdPerRun, maxUsdPerDay: row.maxUsdPerDay, maxOutputTokens: row.maxOutputTokens ?? undefined, concurrency: row.concurrency ?? 1 },
    status: row.status,
    version: row.version,
    publishedVersionId: row.publishedVersionId ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toVersion(row: typeof agentVersionsTable.$inferSelect): AgentVersion {
  return {
    id: row.id,
    agentId: row.agentId,
    version: row.version,
    instructions: row.instructions,
    model: { provider: row.modelProvider, model: row.modelName },
    tools: row.toolGrants,
    triggers: row.triggers,
    approval: row.approvalPolicy,
    limits: { maxSteps: row.maxSteps, maxUsdPerRun: row.maxUsdPerRun, maxUsdPerDay: row.maxUsdPerDay, maxOutputTokens: row.maxOutputTokens ?? undefined, concurrency: row.concurrency ?? 1 },
    createdAt: row.createdAt,
  };
}

async function publishVersion(db: DB, agent: Agent, version: number, now: Date, status: Agent["status"]): Promise<Agent> {
  const snapshot = snapshotAgent(agent, version, now);
  await db.insert(agentVersionsTable).values(versionRow(snapshot));
  await db
    .update(agentsTable)
    .set({ version: snapshot.version, publishedVersionId: snapshot.id, status, updatedAt: now })
    .where(eq(agentsTable.id, agent.id));
  return { ...agent, version: snapshot.version, publishedVersionId: snapshot.id, status, updatedAt: now };
}

function toConnector(row: typeof connectorsTable.$inferSelect): Connector {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    kind: row.kind === "gmail" ? "gmail" : row.kind === "web" ? "web" : "mcp",
    authSecret: row.authSecretKey ? { key: row.authSecretKey } : undefined,
    authType: row.authType === "oauth" || row.authType === "bearer" || row.authType === "none" ? row.authType : "none",
    oauth: row.oauth ?? undefined,
    tools: row.tools,
    status: row.status === "ok" || row.status === "needs_signin" ? row.status : "error",
    statusMessage: row.statusMessage ?? (row.status === "ok" ? undefined : row.status),
    lastSyncAt: row.lastSyncAt ?? undefined,
  };
}

function toApproval(row: typeof approvalsTable.$inferSelect): Approval {
  return {
    id: row.id,
    runId: row.runId,
    stepId: row.stepId,
    connectorId: row.connectorId,
    tool: row.tool,
    args: row.args,
    reason: row.reason,
    status: row.status as Approval["status"],
    decidedBy: row.decidedBy ?? undefined,
    decidedAt: row.decidedAt ?? undefined,
    comment: row.comment ?? undefined,
    createdAt: row.createdAt ?? row.expiresAt,
    expiresAt: row.expiresAt,
  };
}

function toRun(row: {
  id: string;
  agentId: string;
  agentVersion: number;
  agentVersionId?: string | null;
  isTest?: boolean;
  tainted?: boolean;
  taintSources?: string[] | null;
  untrustedNonce?: string | null;
  trigger: string;
  input: string;
  output: string | null;
  status: string;
  startedAt: Date;
  endedAt: Date | null;
  costUsd: number;
  tokensIn: number;
  tokensOut: number;
  traceId: string;
  error: string | null;
}): Run {
  return {
    id: row.id,
    agentId: row.agentId,
    agentVersion: row.agentVersion,
    agentVersionId: row.agentVersionId ?? undefined,
    isTest: row.isTest ?? false,
    tainted: row.tainted ?? false,
    taintSources: row.taintSources ?? [],
    untrustedNonce: row.untrustedNonce ?? undefined,
    trigger: row.trigger as RunTrigger,
    input: row.input,
    output: row.output ?? undefined,
    status: row.status as RunStatus,
    startedAt: row.startedAt,
    endedAt: row.endedAt ?? undefined,
    costUsd: row.costUsd,
    tokensIn: row.tokensIn,
    tokensOut: row.tokensOut,
    traceId: row.traceId,
    error: row.error ?? undefined,
  };
}

function apply(run: Run, patch: RunPatch): Run {
  return {
    ...run,
    status: patch.status ?? run.status,
    output: patch.output ?? run.output,
    endedAt: patch.endedAt ?? run.endedAt,
    costUsd: patch.costUsd ?? run.costUsd,
    tokensIn: patch.tokensIn ?? run.tokensIn,
    tokensOut: patch.tokensOut ?? run.tokensOut,
    traceId: patch.traceId ?? run.traceId,
    error: patch.error ?? run.error,
    startedAt: patch.startedAt ?? run.startedAt,
    tainted: patch.tainted ?? run.tainted,
    taintSources: patch.taintSources ?? run.taintSources,
    untrustedNonce: patch.untrustedNonce ?? run.untrustedNonce,
  };
}

function payloadOf(draft: StepDraft): Record<string, unknown> {
  if (draft.kind === "llm") {
    return {
      model: draft.model,
      tokensIn: draft.tokensIn,
      tokensOut: draft.tokensOut,
      costUsd: draft.costUsd,
      text: draft.text,
      input: draft.input,
      retries: draft.retries,
      ms: draft.ms,
    };
  }
  if (draft.kind === "tool") return { call: draft.call };
  if (draft.kind === "approval") return { approvalId: draft.approvalId, toolCallId: draft.toolCallId };
  return { message: draft.message, ms: draft.ms };
}

function stepFrom(row: { id: string; runId: string; idx: number; kind: string; payload: unknown; startedAt: Date; endedAt: Date }): Step {
  const payload = row.payload as Record<string, never>;
  const base = { id: row.id, runId: row.runId, idx: row.idx, startedAt: row.startedAt, endedAt: row.endedAt };
  if (row.kind === "llm") return { ...base, kind: "llm", ...payload } as Step;
  if (row.kind === "tool") return { ...base, kind: "tool", ...payload } as Step;
  if (row.kind === "approval") return { ...base, kind: "approval", ...payload } as Step;
  return { ...base, kind: "error", ...payload } as Step;
}

export type { Org };
