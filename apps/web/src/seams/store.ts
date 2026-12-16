import type { Agent, AgentStatus, AgentVersion, Approval, Connector, ID, ModelRef, Org, Role, Run, RunStatus, RunTrigger, SettingsChange, Step, StepDraft, ToolCall, ToolGrant, User } from "@/domain/types";

export interface NewAgent {
  name: string;
  description?: string;
  instructions: string;
  model: ModelRef;
  limits: Agent["limits"];
  status?: AgentStatus;
  tools?: ToolGrant[];
  triggers?: Agent["triggers"];
}

export interface NewRun {
  agentId: ID;
  agentVersion: number;
  agentVersionId?: ID;
  trigger: RunTrigger;
  input: string;
  isTest?: boolean;
}

export interface RunPatch {
  status?: RunStatus;
  output?: string;
  endedAt?: Date;
  costUsd?: number;
  tokensIn?: number;
  tokensOut?: number;
  traceId?: string;
  error?: string;
  startedAt?: Date;
  tainted?: boolean;
  taintSources?: string[];
  untrustedNonce?: string;
}

/**
 * Seam 3. Repository interface. Callers see domain types only.
 * v0 ships one adapter: Postgres via Drizzle (a URL, bundled or managed).
 * Activate writes an immutable AgentVersion. Approvals are the inbox; pause-all lives on the org row.
 */
export interface Store {
  id: string;
  org: {
    get: () => Promise<Org | null>;
    save: (org: Org) => Promise<Org>;
  };
  users: {
    get: (id: ID) => Promise<User | null>;
    list: () => Promise<User[]>;
    findByEmail: (email: string) => Promise<User | null>;
    create: (input: { email: string; role: Role; password: string }) => Promise<User>;
    setRole: (id: ID, role: Role) => Promise<User>;
    remove: (id: ID) => Promise<boolean>;
    verifyPassword: (email: string, password: string) => Promise<User | null>;
  };
  agents: {
    list: () => Promise<Agent[]>;
    get: (id: ID) => Promise<Agent | null>;
    create: (input: NewAgent) => Promise<Agent>;
    update: (
      id: ID,
      patch: Partial<Pick<Agent, "name" | "description" | "instructions" | "model" | "limits" | "status" | "tools" | "triggers">>,
    ) => Promise<Agent>;
    /** Snapshot the current draft as the next immutable version and mark the agent active. */
    activate: (id: ID) => Promise<Agent>;
    /** Snapshot the current draft without changing the published version. Used by test runs. */
    snapshotDraft: (id: ID) => Promise<AgentVersion>;
    delete: (id: ID) => Promise<boolean>;
  };
  versions: {
    get: (id: ID) => Promise<AgentVersion | null>;
    forAgent: (agentId: ID) => Promise<AgentVersion[]>;
  };
  runs: {
    list: (agentId?: ID) => Promise<Run[]>;
    get: (id: ID) => Promise<Run | null>;
    create: (input: NewRun) => Promise<Run>;
    /**
     * Move queued or waiting_approval to running.
     * Returns null when the run is already running or terminal, so a retry does not execute again.
     */
    claim: (id: ID) => Promise<Run | null>;
    update: (id: ID, patch: RunPatch) => Promise<Run>;
    appendStep: (runId: ID, step: StepDraft) => Promise<Step>;
    /** Replace the payload of a tool step. Used to finish or close an in-progress write. */
    updateStep: (id: ID, call: ToolCall) => Promise<Step>;
    steps: (runId: ID) => Promise<Step[]>;
    spendToday: (agentId?: ID) => Promise<number>;
    countToday: (agentId?: ID) => Promise<number>;
    /** Delete finished runs, their steps, and their approvals started before cutoff. Leaves waiting_approval. */
    purgeBefore: (cutoff: Date) => Promise<number>;
  };
  settingsChanges: {
    list: () => Promise<SettingsChange[]>;
    record: (input: { userId: ID; field: string; oldValue: string; newValue: string; at?: Date }) => Promise<SettingsChange>;
  };
  connectors: {
    list: () => Promise<Connector[]>;
    get: (id: ID) => Promise<Connector | null>;
    save: (connector: Connector) => Promise<Connector>;
  };
  approvals: {
    create: (input: Omit<Approval, "id" | "status" | "expiresAt" | "createdAt"> & { expiresAt?: Date; createdAt?: Date }) => Promise<Approval>;
    forRun: (runId: ID) => Promise<Approval[]>;
    list: () => Promise<Approval[]>;
    pending: () => Promise<Approval[]>;
    get: (id: ID) => Promise<Approval | null>;
    decide: (id: ID, decision: { status: "approved" | "rejected" | "expired"; userId?: ID; comment?: string }) => Promise<Approval>;
  };
  webhooks: {
    /** True the first time this signature is seen for the agent. */
    claim: (agentId: ID, signature: string, seenAt: Date) => Promise<boolean>;
  };
  /** Ciphertext only. The SecretStore encrypts before writing and decrypts on read. */
  secretBlobs: {
    get: (key: string) => Promise<string | null>;
    set: (key: string, ciphertext: string) => Promise<void>;
    delete: (key: string) => Promise<void>;
  };
}
