import { startTelemetry } from "@/otel/setup";
import { getStore } from "@/server/container";
import { syncInngestInBackground } from "@/server/sync-inngest";

export async function boot(): Promise<void> {
  startTelemetry();
  await getStore();
  syncInngestInBackground();
}
