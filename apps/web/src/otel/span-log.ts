import type { HrTime } from "@opentelemetry/api";
import type { ReadableSpan, SpanExporter } from "@opentelemetry/sdk-trace-base";
import { formatLogLine } from "@/ops/log";

export interface SpanLog {
  name: string;
  traceId: string;
  durationMs: number;
}

/** One console line per span. JSON unless LOG_FORMAT=pretty. */
export function logSpans(spans: SpanLog[]): void {
  for (const span of spans) {
    console.info(
      formatLogLine({
        level: "info",
        msg: "span",
        trace_id: span.traceId,
        name: span.name,
        duration_ms: String(span.durationMs),
      }),
    );
  }
}

export function hrTimeToMs(duration: HrTime): number {
  return Math.round(duration[0] * 1000 + duration[1] / 1e6);
}

/** Replaces ConsoleSpanExporter, which prints a multi-line object per span. */
export class JsonLineSpanExporter implements SpanExporter {
  export(spans: ReadableSpan[], resultCallback: Parameters<SpanExporter["export"]>[1]): void {
    logSpans(spans.map((span) => ({ name: span.name, traceId: span.spanContext().traceId, durationMs: hrTimeToMs(span.duration) })));
    resultCallback({ code: 0 });
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}
