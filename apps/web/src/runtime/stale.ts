import type { Store } from "@/seams/store";

export const DEFAULT_STALE_MS = 15 * 60 * 1000;
export const STALE_RUN_MESSAGE = "This run was marked failed because it stayed running with no step activity for longer than the stale window.";

/** Empty or invalid RUN_STALE_MS uses 15 minutes. */
export function staleWindowMs(raw = process.env.RUN_STALE_MS): number {
  if (!raw || raw.trim() === "") return DEFAULT_STALE_MS;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_STALE_MS;
  return value;
}

/** Mark running runs with no recent step as failed. Waiting approvals are left alone. */
export async function sweepStaleRuns(store: Store, now = new Date(), windowMs = staleWindowMs()): Promise<string[]> {
  const failed: string[] = [];
  for (const run of await store.runs.list()) {
    if (run.status !== "running") continue;
    const steps = await store.runs.steps(run.id);
    const activity = steps.reduce((max, step) => Math.max(max, step.endedAt.getTime()), run.startedAt.getTime());
    if (now.getTime() - activity < windowMs) continue;
    if (!steps.some((step) => step.kind === "error" && step.message === STALE_RUN_MESSAGE)) {
      await store.runs.appendStep(run.id, { kind: "error", message: STALE_RUN_MESSAGE, ms: 0, startedAt: now, endedAt: now });
    }
    await store.runs.update(run.id, { status: "failed", endedAt: now, error: STALE_RUN_MESSAGE });
    failed.push(run.id);
  }
  return failed;
}
