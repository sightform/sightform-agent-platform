export type WaitEvent = { status?: string } | null;

/** A missing event is a timeout. Anything other than approved is a deny. */
export function outcomeFromWait(event: WaitEvent): "allow" | "deny" {
  return event?.status === "approved" ? "allow" : "deny";
}

export interface ApprovalCheckpoint {
  status: string;
  approvalId: string | null;
  timeoutMs: number;
}

/**
 * The Inngest function calls this with step.waitForEvent.
 * Timeout and rejection both deny. Approve resumes the same run.
 */
export async function settleApprovalWait(input: {
  checkpoint: ApprovalCheckpoint;
  waitForEvent: (approvalId: string, timeoutMs: number) => Promise<WaitEvent>;
  onDeny: (approvalId: string, reason: "expired" | "rejected") => Promise<ApprovalCheckpoint>;
  onResume: (approvalId: string) => Promise<ApprovalCheckpoint>;
}): Promise<ApprovalCheckpoint> {
  let checkpoint = input.checkpoint;
  for (let guard = 0; checkpoint.status === "waiting_approval" && checkpoint.approvalId && guard < 8; guard += 1) {
    const approvalId = checkpoint.approvalId;
    const event = await input.waitForEvent(approvalId, checkpoint.timeoutMs);
    if (outcomeFromWait(event) === "deny") {
      return input.onDeny(approvalId, event ? "rejected" : "expired");
    }
    checkpoint = await input.onResume(approvalId);
  }
  return checkpoint;
}

/** Empty or 0 uses the agent policy. A positive number is the wait, in milliseconds. */
export function approvalTimeoutMs(expiresAfterHours: number, raw = process.env.APPROVAL_TIMEOUT_MS): number {
  const hours = expiresAfterHours > 0 ? expiresAfterHours : 24;
  if (!raw || raw === "0") return hours * 60 * 60 * 1000;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return hours * 60 * 60 * 1000;
  return parsed;
}
