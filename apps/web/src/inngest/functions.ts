import { settleApprovalWait, type ApprovalCheckpoint } from "@/runtime/approval-wait";
import { inngest } from "./client";

export const runAgent = inngest.createFunction(
  { id: "agent-run", retries: 2, concurrency: { limit: 8, key: "event.data.agentId" } },
  { event: "agent/run.requested" },
  async ({ event, step, attempt }) => {
    const runId = String(event.data.runId ?? "");
    return settleApprovalWait({
      checkpoint: await step.run("execute-0", () => runOnce(runId, attempt)),
      waitForEvent: async (approvalId, timeoutMs) => {
        const received = await step.waitForEvent(`approval-${approvalId}`, {
          event: "approval/decided",
          timeout: Math.max(1, timeoutMs),
          if: `async.data.approvalId == '${approvalId}'`,
        });
        return received?.data ?? null;
      },
      onDeny: (approvalId, reason) => step.run(`deny-${approvalId}`, () => denyFromEvent(runId, approvalId, reason)),
      onResume: (approvalId) => step.run(`resume-${approvalId}`, () => runOnce(runId, attempt)),
    });
  },
);

async function runOnce(runId: string, attempt = 0): Promise<ApprovalCheckpoint> {
  const { executeAgentRun } = await import("@/runtime/execute");
  const { getStore } = await import("@/server/container");
  const run = await executeAgentRun(runId, { wait: "return", attempt });
  const pending = (await (await getStore()).approvals.forRun(runId)).find((item) => item.status === "pending");
  return {
    status: run?.status ?? "missing",
    approvalId: pending?.id ?? null,
    timeoutMs: pending ? Math.max(1, pending.expiresAt.getTime() - Date.now()) : 1,
  };
}

async function denyFromEvent(runId: string, approvalId: string, reason: "expired" | "rejected"): Promise<ApprovalCheckpoint> {
  const { denyApprovalWait } = await import("@/runtime/execute");
  const { getStore } = await import("@/server/container");
  const store = await getStore();
  const paused = (await store.org.get())?.paused === true;
  const run = await denyApprovalWait(store, runId, approvalId, reason, paused);
  return { status: run.status, approvalId: null, timeoutMs: 0 };
}

export const scheduleTick = inngest.createFunction(
  { id: "schedule-tick" },
  { cron: "* * * * *" },
  async ({ step }) =>
    step.run("tick", async () => {
      const { tickSchedules } = await import("@/triggers/schedule");
      const { getEngine, getStore } = await import("@/server/container");
      const created = await tickSchedules(await getStore(), getEngine());
      return { created: created.length };
    }),
);

export const staleSweep = inngest.createFunction(
  { id: "stale-run-sweep" },
  { cron: "* * * * *" },
  async ({ step }) =>
    step.run("sweep", async () => {
      const { sweepStaleRuns } = await import("@/runtime/stale");
      const { getStore } = await import("@/server/container");
      const failed = await sweepStaleRuns(await getStore());
      return { failed: failed.length };
    }),
);

export const retentionSweep = inngest.createFunction(
  { id: "retention-sweep" },
  { cron: "0 4 * * *" },
  async ({ step }) =>
    step.run("purge", async () => {
      const { sweepRetention } = await import("@/runtime/retention");
      const { getStore } = await import("@/server/container");
      const deleted = await sweepRetention(await getStore());
      return { deleted };
    }),
);

export const functions = [runAgent, scheduleTick, staleSweep, retentionSweep];
