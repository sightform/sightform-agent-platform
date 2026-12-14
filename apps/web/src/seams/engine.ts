export interface RunEngine {
  id: "inline" | "inngest";
  enqueue: (runId: string) => Promise<void>;
  signalApproval: (input: { approvalId: string; runId: string; status: "approved" | "rejected" }) => Promise<void>;
}

/**
 * Thin wrapper so Trigger.dev can replace Inngest later.
 * `inline` runs the same executeAgentRun function in this process (tests, and machines without the engine).
 * `inngest` sends agent/run.requested to the self-hosted server, which calls the function in src/inngest.
 */
export function createRunEngine(): RunEngine {
  if ((process.env.RUN_ENGINE ?? "inline") === "inngest") {
    return {
      id: "inngest",
      async enqueue(runId) {
        const { inngest } = await import("@/inngest/client");
        const { getStore } = await import("@/server/container");
        const run = await (await getStore()).runs.get(runId);
        await inngest.send({ name: "agent/run.requested", data: { runId, agentId: run?.agentId ?? runId } });
      },
      async signalApproval(input) {
        const { inngest } = await import("@/inngest/client");
        await inngest.send({ name: "approval/decided", data: input });
      },
    };
  }
  return {
    id: "inline",
    async signalApproval() {},
    async enqueue(runId) {
      const job = async () => {
        const { executeAgentRun } = await import("@/runtime/execute");
        await executeAgentRun(runId);
      };
      try {
        const { after } = await import("next/server");
        after(() => job());
      } catch {
        void job();
      }
    },
  };
}
