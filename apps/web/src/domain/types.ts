export type ID = string;
export type Role = "owner" | "builder" | "approver" | "viewer";

export interface Org {
  name: string;
  dailyCapUsd: number;
  defaultRunCapUsd: number;
  traceRetentionDays: number;
  paused: boolean;
  defaultModel?: string;
  allowedModels?: string[];
  otlpEndpoint?: string;
}

export interface User {
  id: ID;
  email: string;
  role: Role;
  createdAt: Date;
}

export interface SettingsChange {
  id: ID;
  userId: ID;
  at: Date;
  field: string;
  oldValue: string;
  newValue: string;
}

export interface Session {
  userId: ID;
  email: string;
  role: Role;
}

export type ModelRef = { provider: string; model: string };
export type SecretRef = { key: string };

export type GrantMode = "auto" | "approve" | "deny";

export type ToolGrant = {
  connectorId: ID;
  tool: string;
  mode?: GrantMode;
  /** Hosts web_fetch may call. Empty or omitted means any public site. */
  allowlist?: string[];
  /** How many times this tool may run in one run. Omitted means no cap. */
  maxCalls?: number;
};

export interface ConnectorTool {
  name: string;
  description: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  /** JSON Schema for the tool input. Mock tools omit it. */
  inputSchema?: Record<string, unknown>;
  /** False hides the tool from the builder and the model. Omitted means allowed. */
  allowed?: boolean;
  /** Every tool from an external connector. Set on sync. */
  untrusted?: boolean;
  /** Owner override. Survives sync and wins over the server hint. */
  effectOverride?: "read-only" | "write" | "destructive";
}

/** Public OAuth client settings. Tokens and client secrets stay in the SecretStore. */
export interface ConnectorOAuth {
  clientId?: string;
  resource?: string;
  authorizationEndpoint?: string;
  tokenEndpoint?: string;
  revocationEndpoint?: string;
  scopes?: string;
  /** Connected mailbox. Not a secret. */
  accountEmail?: string;
}

export interface Connector {
  id: ID;
  name: string;
  url: string;
  /** Native Gmail saves drafts. Everything else is an MCP server. */
  kind?: "mcp" | "gmail" | "web";
  authType?: "none" | "bearer" | "oauth";
  /** Env var name, or a known secret ref such as connector/mock. Never a value. */
  authSecret?: SecretRef;
  oauth?: ConnectorOAuth;
  tools: ConnectorTool[];
  status: "ok" | "needs_signin" | "error";
  statusMessage?: string;
  lastSyncAt?: Date;
}

export interface Approval {
  id: ID;
  runId: ID;
  stepId: ID;
  connectorId: ID;
  tool: string;
  args: unknown;
  reason: string;
  status: "pending" | "approved" | "rejected" | "expired";
  decidedBy?: ID;
  decidedAt?: Date;
  comment?: string;
  createdAt: Date;
  expiresAt: Date;
}

export type Trigger =
  | { kind: "manual" }
  | { kind: "schedule"; cron: string; tz: string; input?: string }
  | { kind: "webhook"; secretRef: SecretRef; replayWindowSec: number };

export type ApprovalPolicy = {
  default: "auto-reads" | "approve-all";
  overrides: Record<string, "auto" | "approve" | "deny">;
  expiresAfterHours: number;
};

export type AgentStatus = "draft" | "active" | "paused";

export interface AgentLimits {
  maxSteps: number;
  maxUsdPerRun: number;
  maxUsdPerDay: number;
  /** When set, overrides MODEL_MAX_OUTPUT_TOKENS for this agent. */
  maxOutputTokens?: number;
  /** How many runs of this agent may be active at once. Default 1. */
  concurrency?: number;
}

/** Immutable snapshot written by Activate. Runs execute this, not the editable draft. */
export interface AgentVersion {
  id: ID;
  agentId: ID;
  version: number;
  instructions: string;
  model: ModelRef;
  tools: ToolGrant[];
  triggers: Trigger[];
  approval: ApprovalPolicy;
  limits: AgentLimits;
  createdAt: Date;
}

export interface Agent {
  id: ID;
  name: string;
  description: string;
  instructions: string;
  model: ModelRef;
  tools: ToolGrant[];
  triggers: Trigger[];
  approval: ApprovalPolicy;
  limits: AgentLimits;
  status: AgentStatus;
  /** Published version number. 0 until the first Activate. */
  version: number;
  publishedVersionId?: ID;
  createdAt: Date;
  updatedAt: Date;
}

export type RunTrigger = "manual" | "schedule" | "webhook";

export type RunStatus =
  | "queued"
  | "running"
  | "waiting_approval"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "budget_exceeded"
  | "outcome_unknown";

/** Stored on a tool step. Missing means a completed call from before this field existed. */
export type ToolCallStatus = "in_progress" | "succeeded" | "failed" | "outcome_unknown";

export interface Run {
  id: ID;
  agentId: ID;
  agentVersion: number;
  agentVersionId?: ID;
  trigger: RunTrigger;
  input: string;
  output?: string;
  status: RunStatus;
  startedAt: Date;
  endedAt?: Date;
  costUsd: number;
  tokensIn: number;
  tokensOut: number;
  traceId: string;
  error?: string;
  /** Draft test runs stay out of cost rollups and the agents list stats. */
  isTest?: boolean;
  /** True once webhook input or an external tool result has entered this run. */
  tainted?: boolean;
  taintSources?: string[];
  /** Stable fence id for this run. Set when the run is first tainted. */
  untrustedNonce?: string;
}

export interface ToolCall {
  connectorId: ID;
  tool: string;
  args: unknown;
  result?: unknown;
  error?: string;
  ms: number;
  idempotencyKey: string;
  /** Set when the result came from an external connector and must be fenced. */
  untrusted?: boolean;
  retries?: number;
  status?: ToolCallStatus;
  /** Owner-initiated retries. Automatic replays do not increment this. */
  manualRetries?: number;
}

export type Step =
  | {
      id: ID;
      runId: ID;
      idx: number;
      kind: "llm";
      model: ModelRef;
      tokensIn: number;
      tokensOut: number;
      costUsd: number;
      text: string;
      /** Prompt sent to the model. Redacted before it is stored. */
      input?: string;
      retries?: number;
      ms: number;
      startedAt: Date;
      endedAt: Date;
    }
  | {
      id: ID;
      runId: ID;
      idx: number;
      kind: "tool";
      call: ToolCall;
      startedAt: Date;
      endedAt: Date;
    }
  | {
      id: ID;
      runId: ID;
      idx: number;
      kind: "approval";
      approvalId: ID;
      toolCallId?: string;
      startedAt: Date;
      endedAt: Date;
    }
  | {
      id: ID;
      runId: ID;
      idx: number;
      kind: "error";
      message: string;
      ms: number;
      startedAt: Date;
      endedAt: Date;
    };

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type StepDraft = DistributiveOmit<Step, "id" | "runId" | "idx">;

export const DEFAULT_APPROVAL: ApprovalPolicy = {
  default: "auto-reads",
  overrides: {},
  expiresAfterHours: 24,
};

export const DEFAULT_MAX_STEPS = 8;

export const WRITE_ROLES: Role[] = ["owner", "builder"];

export function canWrite(role: Role): boolean {
  return role === "owner" || role === "builder";
}

export function canApprove(role: Role): boolean {
  return role === "owner" || role === "approver";
}

export const PAUSE_ALL_MESSAGE = "All runs are paused.";
export const APPROVAL_TIMEOUT_MESSAGE = "Approval timed out and was denied.";
export const APPROVAL_REJECTED_MESSAGE = "Rejected.";

export function isTerminal(status: RunStatus): boolean {
  return status === "succeeded" || status === "failed" || status === "cancelled" || status === "budget_exceeded" || status === "outcome_unknown";
}
