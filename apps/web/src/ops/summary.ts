import type { Approval, Connector, Run, RunStatus, Step } from "@/domain/types";

export const RUN_STATUSES: RunStatus[] = [
  "queued",
  "running",
  "waiting_approval",
  "succeeded",
  "failed",
  "cancelled",
  "budget_exceeded",
  "outcome_unknown",
];

const NOT_MODEL_FAILURE = [
  "Step limit reached",
  "Agent version not found",
  "This agent allows no steps",
  "This agent already has",
];

export interface ToolErrorGroup {
  connectorId: string;
  connectorName: string;
  tool: string;
  count: number;
}

export interface OpsWindow {
  label: "Today" | "7 days" | "30 days";
  since: Date;
  runs: number;
  byStatus: Record<RunStatus, number>;
  /** Failed and budget_exceeded, divided by every run in the window. Null when the window is empty. */
  failureRate: number | null;
  /** Nearest-rank percentile of completed run duration, start to end, in milliseconds. */
  p50Ms: number | null;
  p95Ms: number | null;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  pendingApprovals: number;
  oldestPendingAgeMs: number | null;
  toolErrors: ToolErrorGroup[];
  /** Failed model calls divided by runs that reached the model or failed before a step was stored. */
  modelErrorRate: number | null;
}

export function opsWindows(now: Date): { label: OpsWindow["label"]; since: Date }[] {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return [
    { label: "Today", since: today },
    { label: "7 days", since: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) },
    { label: "30 days", since: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) },
  ];
}

export function summarizeOps(input: {
  now: Date;
  runs: Run[];
  steps: Step[];
  approvals: Approval[];
  connectors: Connector[];
  includeTests: boolean;
}): OpsWindow[] {
  return opsWindows(input.now).map((window) => summarizeWindow(window, input));
}

function summarizeWindow(
  window: { label: OpsWindow["label"]; since: Date },
  input: {
    now: Date;
    runs: Run[];
    steps: Step[];
    approvals: Approval[];
    connectors: Connector[];
    includeTests: boolean;
  },
): OpsWindow {
  const runs = input.runs.filter((run) => inWindow(run, window.since, input.includeTests));
  const runIds = new Set(runs.map((run) => run.id));
  const byStatus = emptyStatuses();
  for (const run of runs) byStatus[run.status] += 1;
  const failures = byStatus.failed + byStatus.budget_exceeded;
  const durations = runs
    .filter((run) => run.endedAt)
    .map((run) => run.endedAt!.getTime() - run.startedAt.getTime())
    .filter((ms) => Number.isFinite(ms) && ms >= 0)
    .sort((a, b) => a - b);
  const pending = input.approvals.filter((approval) => {
    if (approval.status !== "pending" || approval.createdAt.getTime() < window.since.getTime()) return false;
    const run = input.runs.find((item) => item.id === approval.runId);
    if (!input.includeTests && run?.isTest) return false;
    return true;
  });
  const oldest = pending.reduce<number | null>((age, approval) => {
    const next = input.now.getTime() - approval.createdAt.getTime();
    return age === null || next > age ? next : age;
  }, null);
  const names = new Map(input.connectors.map((connector) => [connector.id, connector.name]));
  const groups = new Map<string, ToolErrorGroup>();
  for (const step of input.steps) {
    if (step.kind !== "tool" || !step.call.error || !runIds.has(step.runId)) continue;
    const key = `${step.call.connectorId}\0${step.call.tool}`;
    const current = groups.get(key);
    if (current) current.count += 1;
    else {
      groups.set(key, {
        connectorId: step.call.connectorId,
        connectorName: names.get(step.call.connectorId) ?? step.call.connectorId,
        tool: step.call.tool,
        count: 1,
      });
    }
  }
  const stepsByRun = new Map<string, Step[]>();
  for (const step of input.steps) {
    const list = stepsByRun.get(step.runId) ?? [];
    list.push(step);
    stepsByRun.set(step.runId, list);
  }
  let modelFailures = 0;
  let modelAttempts = 0;
  for (const run of runs) {
    const steps = stepsByRun.get(run.id) ?? [];
    const failure = isModelFailure(run, steps);
    const reached = steps.some((step) => step.kind === "llm");
    if (failure) modelFailures += 1;
    if (failure || reached) modelAttempts += 1;
  }
  return {
    label: window.label,
    since: window.since,
    runs: runs.length,
    byStatus,
    failureRate: runs.length === 0 ? null : failures / runs.length,
    p50Ms: percentile(durations, 50),
    p95Ms: percentile(durations, 95),
    tokensIn: runs.reduce((sum, run) => sum + run.tokensIn, 0),
    tokensOut: runs.reduce((sum, run) => sum + run.tokensOut, 0),
    costUsd: runs.reduce((sum, run) => sum + run.costUsd, 0),
    pendingApprovals: pending.length,
    oldestPendingAgeMs: oldest,
    toolErrors: [...groups.values()].sort((a, b) => b.count - a.count || a.tool.localeCompare(b.tool)),
    modelErrorRate: modelAttempts === 0 ? null : modelFailures / modelAttempts,
  };
}

function inWindow(run: Run, since: Date, includeTests: boolean): boolean {
  if (!includeTests && run.isTest) return false;
  return run.startedAt.getTime() >= since.getTime();
}

function isModelFailure(run: Run, steps: Step[]): boolean {
  if (run.status !== "failed") return false;
  const message = run.error ?? steps.find((step) => step.kind === "error")?.message ?? "";
  if (NOT_MODEL_FAILURE.some((prefix) => message.startsWith(prefix))) return false;
  return steps.some((step) => step.kind === "error") || Boolean(run.error);
}

function emptyStatuses(): Record<RunStatus, number> {
  return {
    queued: 0,
    running: 0,
    waiting_approval: 0,
    succeeded: 0,
    failed: 0,
    cancelled: 0,
    budget_exceeded: 0,
    outcome_unknown: 0,
  };
}

/** Nearest rank. p is 50 or 95. */
export function percentile(sortedAsc: number[], p: number): number | null {
  if (sortedAsc.length === 0) return null;
  const rank = Math.ceil((p / 100) * sortedAsc.length) - 1;
  return sortedAsc[Math.min(sortedAsc.length - 1, Math.max(0, rank))] ?? null;
}

export function formatAge(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return "—";
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${minutes % 60}m`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

export function formatRate(rate: number | null): string {
  if (rate === null) return "—";
  return `${Math.round(rate * 1000) / 10}%`;
}

export function formatMs(ms: number | null): string {
  if (ms === null) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}
