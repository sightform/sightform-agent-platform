import { trace } from "@opentelemetry/api";

/** One span from the health route. The trace id is what operators see; export is optional. */
export async function traceHealth(): Promise<{ ok: true; traceId: string }> {
  return trace.getTracer("sightform").startActiveSpan("http.health", async (span) => {
    const traceId = span.spanContext().traceId;
    span.end();
    return { ok: true as const, traceId };
  });
}
