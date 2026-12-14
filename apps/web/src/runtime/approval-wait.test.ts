import { describe, expect, it } from "vitest";
import { approvalTimeoutMs, outcomeFromWait, settleApprovalWait } from "./approval-wait";

const waiting = { status: "waiting_approval", approvalId: "a1", timeoutMs: 25 };

describe("approval wait", () => {
  it("treats a timeout as deny and does not resume", async () => {
    let denied: string | null = null;
    let resumed = false;
    const result = await settleApprovalWait({
      checkpoint: waiting,
      waitForEvent: async () => null,
      onDeny: async (approvalId, reason) => {
        denied = `${approvalId}:${reason}`;
        return { status: "failed", approvalId: null, timeoutMs: 0 };
      },
      onResume: async () => {
        resumed = true;
        return { status: "succeeded", approvalId: null, timeoutMs: 0 };
      },
    });
    expect(outcomeFromWait(null)).toBe("deny");
    expect(denied).toBe("a1:expired");
    expect(resumed).toBe(false);
    expect(result.status).toBe("failed");
  });

  it("resumes only after an approval event", async () => {
    const result = await settleApprovalWait({
      checkpoint: waiting,
      waitForEvent: async () => ({ status: "approved" }),
      onDeny: async () => ({ status: "failed", approvalId: null, timeoutMs: 0 }),
      onResume: async () => ({ status: "succeeded", approvalId: null, timeoutMs: 0 }),
    });
    expect(result.status).toBe("succeeded");
    expect(outcomeFromWait({ status: "rejected" })).toBe("deny");
    expect(approvalTimeoutMs(24, "1500")).toBe(1500);
    expect(approvalTimeoutMs(24, "")).toBe(24 * 60 * 60 * 1000);
  });
});
