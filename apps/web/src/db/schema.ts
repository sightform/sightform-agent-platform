import { boolean, doublePrecision, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import type { AgentLimits, AgentStatus, ApprovalPolicy, ConnectorOAuth, ConnectorTool, ModelRef, Role, ToolGrant, Trigger } from "@/domain/types";

export const orgTable = pgTable("org", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  dailyCapUsd: doublePrecision("daily_cap_usd").notNull(),
  defaultRunCapUsd: doublePrecision("default_run_cap_usd").notNull(),
  traceRetentionDays: integer("trace_retention_days").notNull(),
  paused: boolean("paused").notNull().default(false),
  defaultModel: text("default_model").notNull().default(""),
  allowedModels: jsonb("allowed_models").notNull().$type<string[]>().default([]),
  otlpEndpoint: text("otlp_endpoint").notNull().default(""),
});

export const settingsChangesTable = pgTable("settings_changes", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull(),
  field: text("field").notNull(),
  oldValue: text("old_value").notNull(),
  newValue: text("new_value").notNull(),
});

export const usersTable = pgTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  role: text("role").notNull().$type<Role>(),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

export const agentsTable = pgTable("agents", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  instructions: text("instructions").notNull(),
  modelProvider: text("model_provider").notNull(),
  modelName: text("model_name").notNull(),
  toolGrants: jsonb("tool_grants").notNull().$type<ToolGrant[]>(),
  triggers: jsonb("triggers").notNull().$type<Trigger[]>(),
  approvalPolicy: jsonb("approval_policy").notNull().$type<ApprovalPolicy>(),
  maxSteps: integer("max_steps").notNull(),
  maxUsdPerRun: doublePrecision("max_usd_per_run").notNull(),
  maxUsdPerDay: doublePrecision("max_usd_per_day").notNull(),
  maxOutputTokens: integer("max_output_tokens"),
  concurrency: integer("concurrency").notNull().default(1),
  status: text("status").notNull().$type<AgentStatus>(),
  version: integer("version").notNull(),
  publishedVersionId: text("published_version_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
});

export const agentVersionsTable = pgTable("agent_versions", {
  id: text("id").primaryKey(),
  agentId: text("agent_id").notNull(),
  version: integer("version").notNull(),
  instructions: text("instructions").notNull(),
  modelProvider: text("model_provider").notNull(),
  modelName: text("model_name").notNull(),
  toolGrants: jsonb("tool_grants").notNull().$type<ToolGrant[]>(),
  triggers: jsonb("triggers").notNull().$type<Trigger[]>(),
  approvalPolicy: jsonb("approval_policy").notNull().$type<ApprovalPolicy>(),
  maxSteps: integer("max_steps").notNull(),
  maxUsdPerRun: doublePrecision("max_usd_per_run").notNull(),
  maxUsdPerDay: doublePrecision("max_usd_per_day").notNull(),
  maxOutputTokens: integer("max_output_tokens"),
  concurrency: integer("concurrency").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

export const runsTable = pgTable("runs", {
  id: text("id").primaryKey(),
  agentId: text("agent_id").notNull(),
  agentVersion: integer("agent_version").notNull(),
  agentVersionId: text("agent_version_id"),
  isTest: boolean("is_test").notNull().default(false),
  tainted: boolean("tainted").notNull().default(false),
  taintSources: jsonb("taint_sources").notNull().$type<string[]>().default([]),
  untrustedNonce: text("untrusted_nonce"),
  trigger: text("trigger").notNull(),
  input: text("input").notNull(),
  output: text("output"),
  status: text("status").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  costUsd: doublePrecision("cost_usd").notNull(),
  tokensIn: integer("tokens_in").notNull(),
  tokensOut: integer("tokens_out").notNull(),
  traceId: text("trace_id").notNull(),
  error: text("error"),
});

export const connectorsTable = pgTable("connectors", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  url: text("url").notNull(),
  kind: text("kind").notNull().default("mcp"),
  authSecretKey: text("auth_secret_key"),
  authType: text("auth_type").notNull().default("none"),
  oauth: jsonb("oauth").$type<ConnectorOAuth | null>(),
  tools: jsonb("tools").notNull().$type<ConnectorTool[]>(),
  status: text("status").notNull(),
  statusMessage: text("status_message"),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
});

export const approvalsTable = pgTable("approvals", {
  id: text("id").primaryKey(),
  runId: text("run_id").notNull(),
  stepId: text("step_id").notNull(),
  connectorId: text("connector_id").notNull(),
  tool: text("tool").notNull(),
  args: jsonb("args").notNull(),
  reason: text("reason").notNull(),
  status: text("status").notNull(),
  decidedBy: text("decided_by"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  comment: text("comment"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const webhookReceiptsTable = pgTable("webhook_receipts", {
  id: text("id").primaryKey(),
  agentId: text("agent_id").notNull(),
  signature: text("signature").notNull(),
  seenAt: timestamp("seen_at", { withTimezone: true }).notNull(),
});

export const secretBlobsTable = pgTable("secret_blobs", {
  key: text("key").primaryKey(),
  ciphertext: text("ciphertext").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
});

export const stepsTable = pgTable("steps", {
  id: text("id").primaryKey(),
  runId: text("run_id").notNull(),
  idx: integer("idx").notNull(),
  kind: text("kind").notNull(),
  payload: jsonb("payload").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  endedAt: timestamp("ended_at", { withTimezone: true }).notNull(),
});

export const SCHEMA_SQL = [
  `CREATE TABLE IF NOT EXISTS org (
    id text PRIMARY KEY,
    name text NOT NULL,
    daily_cap_usd double precision NOT NULL,
    default_run_cap_usd double precision NOT NULL,
    trace_retention_days integer NOT NULL,
    paused boolean NOT NULL DEFAULT false,
    default_model text NOT NULL DEFAULT '',
    allowed_models jsonb NOT NULL DEFAULT '[]',
    otlp_endpoint text NOT NULL DEFAULT ''
  )`,
  `ALTER TABLE org ADD COLUMN IF NOT EXISTS paused boolean NOT NULL DEFAULT false`,
  `ALTER TABLE org ADD COLUMN IF NOT EXISTS default_model text NOT NULL DEFAULT ''`,
  `ALTER TABLE org ADD COLUMN IF NOT EXISTS allowed_models jsonb NOT NULL DEFAULT '[]'`,
  `ALTER TABLE org ADD COLUMN IF NOT EXISTS otlp_endpoint text NOT NULL DEFAULT ''`,
  `CREATE TABLE IF NOT EXISTS settings_changes (
    id text PRIMARY KEY,
    user_id text NOT NULL,
    at timestamptz NOT NULL,
    field text NOT NULL,
    old_value text NOT NULL,
    new_value text NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS users (
    id text PRIMARY KEY,
    email text NOT NULL UNIQUE,
    role text NOT NULL,
    password_hash text NOT NULL,
    created_at timestamptz NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS agents (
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
    max_output_tokens integer,
    concurrency integer NOT NULL DEFAULT 1,
    status text NOT NULL,
    version integer NOT NULL,
    published_version_id text,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL
  )`,
  `ALTER TABLE agents ADD COLUMN IF NOT EXISTS published_version_id text`,
  `ALTER TABLE agents ADD COLUMN IF NOT EXISTS max_output_tokens integer`,
  `ALTER TABLE agents ADD COLUMN IF NOT EXISTS concurrency integer NOT NULL DEFAULT 1`,
  `CREATE TABLE IF NOT EXISTS agent_versions (
    id text PRIMARY KEY,
    agent_id text NOT NULL,
    version integer NOT NULL,
    instructions text NOT NULL,
    model_provider text NOT NULL,
    model_name text NOT NULL,
    tool_grants jsonb NOT NULL,
    triggers jsonb NOT NULL,
    approval_policy jsonb NOT NULL,
    max_steps integer NOT NULL,
    max_usd_per_run double precision NOT NULL,
    max_usd_per_day double precision NOT NULL,
    max_output_tokens integer,
    concurrency integer NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL,
    UNIQUE (agent_id, version)
  )`,
  `ALTER TABLE agent_versions ADD COLUMN IF NOT EXISTS max_output_tokens integer`,
  `ALTER TABLE agent_versions ADD COLUMN IF NOT EXISTS concurrency integer NOT NULL DEFAULT 1`,
  `INSERT INTO agent_versions (
     id, agent_id, version, instructions, model_provider, model_name, tool_grants, triggers,
     approval_policy, max_steps, max_usd_per_run, max_usd_per_day, created_at
   )
   SELECT a.id || '-v' || a.version::text, a.id, a.version, a.instructions, a.model_provider, a.model_name,
          a.tool_grants, a.triggers, a.approval_policy, a.max_steps, a.max_usd_per_run, a.max_usd_per_day, a.updated_at
   FROM agents a
   WHERE a.version >= 1
     AND NOT EXISTS (SELECT 1 FROM agent_versions v WHERE v.agent_id = a.id AND v.version = a.version)`,
  `UPDATE agents AS a
     SET published_version_id = v.id
     FROM agent_versions v
     WHERE a.published_version_id IS NULL AND v.agent_id = a.id AND v.version = a.version`,
  `CREATE TABLE IF NOT EXISTS runs (
    id text PRIMARY KEY,
    agent_id text NOT NULL,
    agent_version integer NOT NULL,
    agent_version_id text,
    is_test boolean NOT NULL DEFAULT false,
    tainted boolean NOT NULL DEFAULT false,
    taint_sources jsonb NOT NULL DEFAULT '[]',
    untrusted_nonce text,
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
  )`,
  `ALTER TABLE runs ADD COLUMN IF NOT EXISTS agent_version_id text`,
  `ALTER TABLE runs ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false`,
  `ALTER TABLE runs ADD COLUMN IF NOT EXISTS tainted boolean NOT NULL DEFAULT false`,
  `ALTER TABLE runs ADD COLUMN IF NOT EXISTS taint_sources jsonb NOT NULL DEFAULT '[]'`,
  `ALTER TABLE runs ADD COLUMN IF NOT EXISTS untrusted_nonce text`,
  `UPDATE runs AS r
     SET agent_version_id = v.id
     FROM agent_versions v
     WHERE r.agent_version_id IS NULL AND v.agent_id = r.agent_id AND v.version = r.agent_version`,
  `CREATE INDEX IF NOT EXISTS runs_agent_idx ON runs (agent_id, started_at)`,
  `CREATE TABLE IF NOT EXISTS steps (
    id text PRIMARY KEY,
    run_id text NOT NULL,
    idx integer NOT NULL,
    kind text NOT NULL,
    payload jsonb NOT NULL,
    started_at timestamptz NOT NULL,
    ended_at timestamptz NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS steps_run_idx ON steps (run_id, idx)`,
  `CREATE TABLE IF NOT EXISTS connectors (
    id text PRIMARY KEY,
    name text NOT NULL,
    url text NOT NULL,
    kind text NOT NULL DEFAULT 'mcp',
    auth_secret_key text,
    auth_type text NOT NULL DEFAULT 'none',
    oauth jsonb,
    tools jsonb NOT NULL,
    status text NOT NULL,
    status_message text,
    last_sync_at timestamptz
  )`,
  `ALTER TABLE connectors ADD COLUMN IF NOT EXISTS status_message text`,
  `ALTER TABLE connectors ADD COLUMN IF NOT EXISTS auth_type text NOT NULL DEFAULT 'none'`,
  `ALTER TABLE connectors ADD COLUMN IF NOT EXISTS oauth jsonb`,
  `ALTER TABLE connectors ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'mcp'`,
  `CREATE TABLE IF NOT EXISTS secret_blobs (
    key text PRIMARY KEY,
    ciphertext text NOT NULL,
    updated_at timestamptz NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS approvals (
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
    created_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL
  )`,
  `ALTER TABLE approvals ADD COLUMN IF NOT EXISTS created_at timestamptz`,
  `UPDATE approvals AS a
     SET created_at = coalesce(
       (SELECT r.started_at FROM runs r WHERE r.id = a.run_id),
       a.expires_at - interval '24 hours',
       now()
     )
     WHERE a.created_at IS NULL AND a.status = 'pending'`,
  `UPDATE approvals SET created_at = coalesce(decided_at, expires_at, now()) WHERE created_at IS NULL`,
  `ALTER TABLE approvals ALTER COLUMN created_at SET NOT NULL`,
  `UPDATE approvals AS a
     SET created_at = coalesce(
       (SELECT r.started_at FROM runs r WHERE r.id = a.run_id),
       a.expires_at - interval '24 hours'
     )
     WHERE a.status = 'pending' AND (a.created_at = a.expires_at OR a.created_at > now())`,
  `CREATE TABLE IF NOT EXISTS webhook_receipts (
    id text PRIMARY KEY,
    agent_id text NOT NULL,
    signature text NOT NULL,
    seen_at timestamptz NOT NULL,
    UNIQUE (agent_id, signature)
  )`,
];

export type LimitsColumn = AgentLimits;
export type ModelColumns = ModelRef;
