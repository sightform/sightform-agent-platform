import { describe, expect, it } from "vitest";
import type { Approval, Connector, Run, Step } from "@/domain/types";
import { noteSecret, resetNotedSecrets } from "@/gateway/redact";
import { formatLogLine } from "./log";
import { summarizeOps } from "./summary";

const now = new Date("2026-12-16T12:00:00.000Z");
const secret = "planted-secret-value-xxxx";

describe("ops summary", () => {
  it("matches a direct count of a seeded day", () => {
    const connectors: Connector[] = [
      { id: "jobs", name: "Jobs", url: "https://jobs.example/mcp", authType: "bearer", tools: [], status: "ok" },
    ];
    const runs = [
      run("r1", "succeeded", hoursAgo(2), 1000, 10, 20, 0.1),
      run("r2", "succeeded", hoursAgo(3), 3000, 5, 5, 0.2),
      run("r3", "failed", hoursAgo(1), 2000, 1, 0, 0, "connection reset"),
      run("r4", "failed", hoursAgo(4), 500, 0, 0, 0, "Step limit reached before a final answer"),
      run("r5", "budget_exceeded", hoursAgo(5), 800, 2, 2, 0.05),
      run("test", "succeeded", hoursAgo(1), 50, 9, 9, 1, undefined, true),
      run("old", "succeeded", daysAgo(8), 4000, 7, 7, 0.4),
    ];
    const steps: Step[] = [
      llm("r1"),
      llm("r2"),
      errorStep("r3", "connection reset"),
      llm("r4"),
      errorStep("r4", "Step limit reached before a final answer"),
      llm("r5"),
      toolStep("r1", "jobs", "search_jobs", "nope"),
      toolStep("r2", "jobs", "search_jobs", `boom ${secret}`),
      toolStep("r1", "jobs", "charge_card", "declined"),
      toolStep("test", "jobs", "search_jobs", "hidden"),
      toolStep("old", "jobs", "lookup", "stale"),
    ];
    const approvals = [
      approval("a1", "r1", hoursAgo(2)),
      approval("a2", "r2", daysAgo(10)),
      approval("a3", "old", daysAgo(40)),
      approval("a4", "test", hoursAgo(1)),
    ];

    const windows = summarizeOps({ now, runs, steps, approvals, connectors, includeTests: false });
    const today = windows.find((item) => item.label === "Today");
    const week = windows.find((item) => item.label === "7 days");
    const month = windows.find((item) => item.label === "30 days");
    const counted = countLikeSql(runs, steps, approvals, new Date("2026-12-16T00:00:00.000Z"), false);

    expect(today?.runs).toBe(counted.runs);
    expect(today?.failureRate).toBe(counted.failureRate);
    expect(today?.p50Ms).toBe(counted.p50Ms);
    expect(today?.p95Ms).toBe(counted.p95Ms);
    expect(today?.tokensIn).toBe(counted.tokensIn);
    expect(today?.tokensOut).toBe(counted.tokensOut);
    expect(today?.costUsd).toBeCloseTo(counted.costUsd);
    expect(today?.pendingApprovals).toBe(counted.pendingApprovals);
    expect(today?.toolErrors.map((item) => `${item.connectorId}/${item.tool}:${item.count}`).sort()).toEqual(counted.toolErrors);
    expect(today?.byStatus.succeeded).toBe(2);
    expect(today?.byStatus.failed).toBe(2);
    expect(today?.byStatus.budget_exceeded).toBe(1);
    expect(today?.runs).toBe(5);
    expect(today?.failureRate).toBe(3 / 5);
    expect(today?.p50Ms).toBe(1000);
    expect(today?.p95Ms).toBe(3000);
    expect(today?.tokensIn).toBe(18);
    expect(today?.tokensOut).toBe(27);
    expect(today?.costUsd).toBeCloseTo(0.35);
    expect(today?.pendingApprovals).toBe(1);
    expect(today?.oldestPendingAgeMs).toBe(2 * 60 * 60 * 1000);
    expect(today?.toolErrors).toEqual([
      { connectorId: "jobs", connectorName: "Jobs", tool: "search_jobs", count: 2 },
      { connectorId: "jobs", connectorName: "Jobs", tool: "charge_card", count: 1 },
    ]);
    expect(today?.modelErrorRate).toBe(1 / 5);
    expect(week?.runs).toBe(5);
    expect(week?.pendingApprovals).toBe(1);
    expect(month?.runs).toBe(6);
    expect(month?.pendingApprovals).toBe(2);
    expect(JSON.stringify(windows)).not.toContain(secret);
  });

  it("counts outcome_unknown runs", () => {
    const unknown = run("u1", "outcome_unknown", hoursAgo(1), 100, 0, 0, 0, "A write may have reached the other system, and the outcome was not stored.");
    const windows = summarizeOps({ now, runs: [unknown], steps: [], approvals: [], connectors: [], includeTests: false });
    expect(windows.find((item) => item.label === "Today")?.byStatus.outcome_unknown).toBe(1);
  });
});

describe("ops logs", () => {
  it("strips a planted secret from the JSON line", () => {
    noteSecret(secret);
    try {
      const line = formatLogLine(
        { level: "error", msg: `model failed ${secret}`, run_id: "r1", agent_id: "a1", trace_id: "t1", step: "llm", tool: "search_jobs" },
        { LOG_FORMAT: "json" },
      );
      expect(line.startsWith("{")).toBe(true);
      expect(JSON.parse(line)).toMatchObject({ level: "error", run_id: "r1", agent_id: "a1", trace_id: "t1", step: "llm", tool: "search_jobs" });
      expect(line).not.toContain(secret);
      expect(line).toContain("[redacted]");
    } finally {
      resetNotedSecrets();
    }
  });
});

function countLikeSql(runs: Run[], steps: Step[], approvals: Approval[], since: Date, includeTests: boolean) {
  const chosen = runs.filter((item) => (includeTests || !item.isTest) && item.startedAt.getTime() >= since.getTime());
  const ids = new Set(chosen.map((item) => item.id));
  const failed = chosen.filter((item) => item.status === "failed" || item.status === "budget_exceeded").length;
  const durations = chosen
    .filter((item) => item.endedAt)
    .map((item) => item.endedAt!.getTime() - item.startedAt.getTime())
    .sort((a, b) => a - b);
  const rank = (p: number) => (durations.length === 0 ? null : durations[Math.ceil((p / 100) * durations.length) - 1]);
  const pending = approvals.filter((item) => item.status === "pending" && item.createdAt.getTime() >= since.getTime() && ids.has(item.runId) && (includeTests || !runs.find((run) => run.id === item.runId)?.isTest));
  const toolErrors = new Map<string, number>();
  for (const step of steps) {
    if (step.kind !== "tool" || !step.call.error || !ids.has(step.runId)) continue;
    const key = `${step.call.connectorId}/${step.call.tool}`;
    toolErrors.set(key, (toolErrors.get(key) ?? 0) + 1);
  }
  return {
    runs: chosen.length,
    failureRate: chosen.length === 0 ? null : failed / chosen.length,
    p50Ms: rank(50),
    p95Ms: rank(95),
    tokensIn: chosen.reduce((sum, item) => sum + item.tokensIn, 0),
    tokensOut: chosen.reduce((sum, item) => sum + item.tokensOut, 0),
    costUsd: chosen.reduce((sum, item) => sum + item.costUsd, 0),
    pendingApprovals: pending.length,
    toolErrors: [...toolErrors.entries()].map(([key, count]) => `${key}:${count}`).sort(),
  };
}

function hoursAgo(hours: number): Date {
  return new Date(now.getTime() - hours * 60 * 60 * 1000);
}

function daysAgo(days: number): Date {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
}

function run(id: string, status: Run["status"], startedAt: Date, durationMs: number, tokensIn: number, tokensOut: number, costUsd: number, error?: string, isTest = false): Run {
  return {
    id,
    agentId: "agent",
    agentVersion: 1,
    trigger: "manual",
    input: "go",
    status,
    startedAt,
    endedAt: new Date(startedAt.getTime() + durationMs),
    costUsd,
    tokensIn,
    tokensOut,
    traceId: "trace",
    error,
    isTest,
  };
}

function llm(runId: string): Step {
  return {
    id: `llm-${runId}`,
    runId,
    idx: 0,
    kind: "llm",
    model: { provider: "mock", model: "mock" },
    tokensIn: 1,
    tokensOut: 1,
    costUsd: 0,
    text: "ok",
    ms: 1,
    startedAt: now,
    endedAt: now,
  };
}

function errorStep(runId: string, message: string): Step {
  return { id: `err-${runId}`, runId, idx: 1, kind: "error", message, ms: 0, startedAt: now, endedAt: now };
}

function toolStep(runId: string, connectorId: string, tool: string, error: string): Step {
  return {
    id: `tool-${runId}-${tool}`,
    runId,
    idx: 2,
    kind: "tool",
    call: { connectorId, tool, args: {}, error, ms: 1, idempotencyKey: `${runId}:${tool}` },
    startedAt: now,
    endedAt: now,
  };
}

function approval(id: string, runId: string, createdAt: Date): Approval {
  return {
    id,
    runId,
    stepId: "s",
    connectorId: "jobs",
    tool: "send",
    args: {},
    reason: "approve",
    status: "pending",
    createdAt,
    expiresAt: new Date(createdAt.getTime() + 86400000),
  };
}
