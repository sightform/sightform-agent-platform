import type { Store } from "@/seams/store";

/** Delete finished runs older than the org retention window. Leaves waiting_approval. */
export async function sweepRetention(store: Store, now = new Date()): Promise<number> {
  const org = await store.org.get();
  const days = org?.traceRetentionDays ?? 14;
  if (!Number.isFinite(days) || days < 1) return 0;
  const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  return store.runs.purgeBefore(cutoff);
}
