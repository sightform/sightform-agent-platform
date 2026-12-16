import { randomUUID } from "node:crypto";
import { hashPassword, verifyPassword } from "@/domain/password";
import type { Agent, AgentVersion, Approval, Connector, Org, Run, SettingsChange, Step, StepDraft, ToolCall, User } from "@/domain/types";
import type { NewAgent, NewRun, RunPatch, Store } from "@/seams/store";
import { redactValue } from "@/gateway/redact";
import { snapshotAgent } from "./version-snapshot";

interface UserRow extends User {
  passwordHash: string;
}

function startOfUtcDay(now = new Date()): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

export function createMemoryStore(): Store {
  let org: Org | null = null;
  const users: UserRow[] = [];
  const agents: Agent[] = [];
  const versions: AgentVersion[] = [];
  const runs: Run[] = [];
  const steps: Step[] = [];
  const connectors: Connector[] = [];
  const approvals: Approval[] = [];
  const settingsChanges: SettingsChange[] = [];
  const secretBlobs = new Map<string, string>();
  const webhookSeen = new Set<string>();

  function mustRun(id: string): Run {
    const run = runs.find((item) => item.id === id);
    if (!run) throw new Error(`Run ${id} not found`);
    return run;
  }

  return {
    id: "memory",
    org: {
      async get() {
        return org;
      },
      async save(next) {
        org = { ...next };
        return org;
      },
    },
    users: {
      async get(id) {
        const user = users.find((item) => item.id === id);
        return user ? strip(user) : null;
      },
      async list() {
        return users.map(strip);
      },
      async findByEmail(email) {
        const user = users.find((item) => item.email === email.trim().toLowerCase());
        return user ? strip(user) : null;
      },
      async create(input) {
        const email = input.email.trim().toLowerCase();
        if (users.some((item) => item.email === email)) throw new Error("Email already exists");
        const user: UserRow = {
          id: randomUUID(),
          email,
          role: input.role,
          createdAt: new Date(),
          passwordHash: hashPassword(input.password),
        };
        users.push(user);
        return strip(user);
      },
      async setRole(id, role) {
        const user = users.find((item) => item.id === id);
        if (!user) throw new Error(`User ${id} not found`);
        user.role = role;
        return strip(user);
      },
      async remove(id) {
        const index = users.findIndex((item) => item.id === id);
        if (index < 0) return false;
        users.splice(index, 1);
        return true;
      },
      async verifyPassword(email, password) {
        const user = users.find((item) => item.email === email.trim().toLowerCase());
        if (!user || !verifyPassword(password, user.passwordHash)) return null;
        return strip(user);
      },
    },
    agents: {
      async list() {
        return [...agents].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
      },
      async get(id) {
        return agents.find((item) => item.id === id) ?? null;
      },
      async create(input) {
        const now = new Date();
        const agent = agentFrom(input, now);
        if (agent.status !== "draft") {
          const version = snapshotAgent(agent, 1, now);
          versions.push(version);
          agent.version = version.version;
          agent.publishedVersionId = version.id;
        }
        agents.push(agent);
        return agent;
      },
      async update(id, patch) {
        const agent = agents.find((item) => item.id === id);
        if (!agent) throw new Error(`Agent ${id} not found`);
        if (patch.name !== undefined) agent.name = patch.name;
        if (patch.description !== undefined) agent.description = patch.description;
        if (patch.instructions !== undefined) agent.instructions = patch.instructions;
        if (patch.model !== undefined) agent.model = patch.model;
        if (patch.status !== undefined) agent.status = patch.status;
        if (patch.limits !== undefined) agent.limits = patch.limits;
        if (patch.tools !== undefined) agent.tools = patch.tools;
        if (patch.triggers !== undefined) agent.triggers = patch.triggers;
        agent.updatedAt = new Date();
        return agent;
      },
      async activate(id) {
        const agent = agents.find((item) => item.id === id);
        if (!agent) throw new Error(`Agent ${id} not found`);
        const nextNumber = versions.filter((item) => item.agentId === id).reduce((max, item) => Math.max(max, item.version), 0) + 1;
        const version = snapshotAgent(agent, nextNumber, new Date());
        versions.push(version);
        agent.version = version.version;
        agent.publishedVersionId = version.id;
        agent.status = "active";
        agent.updatedAt = version.createdAt;
        return agent;
      },
      async snapshotDraft(id) {
        const agent = agents.find((item) => item.id === id);
        if (!agent) throw new Error(`Agent ${id} not found`);
        const nextNumber = versions.filter((item) => item.agentId === id).reduce((max, item) => Math.max(max, item.version), 0) + 1;
        const version = snapshotAgent(agent, nextNumber, new Date());
        versions.push(version);
        return version;
      },
      async delete(id) {
        const index = agents.findIndex((item) => item.id === id);
        if (index < 0) return false;
        agents.splice(index, 1);
        return true;
      },
    },
    runs: {
      async list(agentId) {
        return runs
          .filter((run) => !agentId || run.agentId === agentId)
          .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
      },
      async get(id) {
        return runs.find((run) => run.id === id) ?? null;
      },
      async create(input) {
        const agent = agents.find((item) => item.id === input.agentId);
        const run = runFrom({
          ...input,
          agentVersion: input.agentVersion || agent?.version || 1,
          agentVersionId: input.agentVersionId ?? agent?.publishedVersionId,
        });
        runs.push(run);
        return run;
      },
      async claim(id) {
        const run = runs.find((item) => item.id === id);
        if (!run) return null;
        if (run.status === "queued") {
          run.status = "running";
          run.startedAt = new Date();
          return run;
        }
        if (run.status === "waiting_approval") {
          run.status = "running";
          return run;
        }
        return null;
      },
      async update(id, patch) {
        const run = mustRun(id);
        applyRunPatch(run, redactValue(patch));
        return run;
      },
      async appendStep(runId, draft) {
        mustRun(runId);
        const safe = redactValue(draft);
        const idx = steps.filter((step) => step.runId === runId).length;
        const step = { ...safe, id: randomUUID(), runId, idx } as Step;
        steps.push(step);
        return step;
      },
      async updateStep(id, call) {
        const step = steps.find((item) => item.id === id);
        if (!step || step.kind !== "tool") throw new Error(`Step ${id} not found`);
        step.call = redactValue(call);
        step.endedAt = new Date();
        return step;
      },
      async steps(runId) {
        return steps.filter((step) => step.runId === runId).sort((a, b) => a.idx - b.idx);
      },
      async spendToday(agentId) {
        const start = startOfUtcDay();
        return runs
          .filter((run) => !run.isTest && (!agentId || run.agentId === agentId) && run.startedAt.getTime() >= start)
          .reduce((sum, run) => sum + run.costUsd, 0);
      },
      async countToday(agentId) {
        const start = startOfUtcDay();
        return runs.filter((run) => !run.isTest && (!agentId || run.agentId === agentId) && run.startedAt.getTime() >= start).length;
      },
      async purgeBefore(cutoff) {
        const doomed = new Set(
          runs.filter((run) => run.status !== "waiting_approval" && run.startedAt.getTime() < cutoff.getTime()).map((run) => run.id),
        );
        const keptRuns = runs.filter((run) => !doomed.has(run.id));
        runs.splice(0, runs.length, ...keptRuns);
        const keptSteps = steps.filter((step) => !doomed.has(step.runId));
        steps.splice(0, steps.length, ...keptSteps);
        const keptApprovals = approvals.filter((item) => !doomed.has(item.runId));
        approvals.splice(0, approvals.length, ...keptApprovals);
        return doomed.size;
      },
    },
    settingsChanges: {
      async list() {
        return [...settingsChanges].sort((a, b) => b.at.getTime() - a.at.getTime());
      },
      async record(input) {
        const row: SettingsChange = {
          id: randomUUID(),
          userId: input.userId,
          at: input.at ?? new Date(),
          field: input.field,
          oldValue: input.oldValue,
          newValue: input.newValue,
        };
        settingsChanges.push(row);
        return row;
      },
    },
    connectors: {
      async list() {
        return [...connectors];
      },
      async get(id) {
        return connectors.find((item) => item.id === id) ?? null;
      },
      async save(connector) {
        const index = connectors.findIndex((item) => item.id === connector.id);
        if (index >= 0) connectors[index] = connector;
        else connectors.push(connector);
        return connector;
      },
    },
    approvals: {
      async create(input) {
        const approval: Approval = {
          ...input,
          id: randomUUID(),
          status: "pending",
          createdAt: input.createdAt ?? new Date(),
          expiresAt: input.expiresAt ?? new Date(Date.now() + 24 * 60 * 60 * 1000),
        };
        approvals.push(approval);
        return approval;
      },
      async forRun(runId) {
        return approvals.filter((item) => item.runId === runId);
      },
      async list() {
        return [...approvals];
      },
      async pending() {
        return approvals.filter((item) => item.status === "pending");
      },
      async get(id) {
        return approvals.find((item) => item.id === id) ?? null;
      },
      async decide(id, decision) {
        const approval = approvals.find((item) => item.id === id);
        if (!approval) throw new Error(`Approval ${id} not found`);
        approval.status = decision.status;
        if (decision.userId) approval.decidedBy = decision.userId;
        if (decision.comment !== undefined) approval.comment = decision.comment;
        approval.decidedAt = new Date();
        return approval;
      },
    },
    versions: {
      async get(id) {
        return versions.find((item) => item.id === id) ?? null;
      },
      async forAgent(agentId) {
        return versions.filter((item) => item.agentId === agentId).sort((a, b) => a.version - b.version);
      },
    },
    secretBlobs: {
      async get(key) {
        return secretBlobs.get(key) ?? null;
      },
      async set(key, ciphertext) {
        secretBlobs.set(key, ciphertext);
      },
      async delete(key) {
        secretBlobs.delete(key);
      },
    },
    webhooks: {
      async claim(agentId, signature) {
        const key = `${agentId}:${signature}`;
        if (webhookSeen.has(key)) return false;
        webhookSeen.add(key);
        return true;
      },
    },
  };
}

function strip(user: UserRow): User {
  return { id: user.id, email: user.email, role: user.role, createdAt: user.createdAt };
}

function agentFrom(input: NewAgent, now: Date): Agent {
  return {
    id: randomUUID(),
    name: input.name,
    description: input.description ?? "",
    instructions: input.instructions,
    model: input.model,
    tools: input.tools ?? [],
    triggers: input.triggers ?? [{ kind: "manual" }],
    approval: { default: "auto-reads", overrides: {}, expiresAfterHours: 24 },
    limits: input.limits,
    status: input.status ?? "active",
    version: 0,
    createdAt: now,
    updatedAt: now,
  };
}

function runFrom(input: NewRun): Run {
  return {
    id: randomUUID(),
    agentId: input.agentId,
    agentVersion: input.agentVersion,
    agentVersionId: input.agentVersionId,
    trigger: input.trigger,
    input: input.input,
    isTest: input.isTest,
    status: "queued",
    startedAt: new Date(),
    costUsd: 0,
    tokensIn: 0,
    tokensOut: 0,
    traceId: "",
  };
}

function applyRunPatch(run: Run, patch: RunPatch) {
  if (patch.status !== undefined) run.status = patch.status;
  if (patch.output !== undefined) run.output = patch.output;
  if (patch.endedAt !== undefined) run.endedAt = patch.endedAt;
  if (patch.costUsd !== undefined) run.costUsd = patch.costUsd;
  if (patch.tokensIn !== undefined) run.tokensIn = patch.tokensIn;
  if (patch.tokensOut !== undefined) run.tokensOut = patch.tokensOut;
  if (patch.traceId !== undefined) run.traceId = patch.traceId;
  if (patch.error !== undefined) run.error = patch.error;
  if (patch.startedAt !== undefined) run.startedAt = patch.startedAt;
  if (patch.tainted !== undefined) run.tainted = patch.tainted;
  if (patch.taintSources !== undefined) run.taintSources = patch.taintSources;
  if (patch.untrustedNonce !== undefined) run.untrustedNonce = patch.untrustedNonce;
}
