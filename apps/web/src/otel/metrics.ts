import { metrics, type Counter, type Histogram } from "@opentelemetry/api";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { ATTR_SERVICE_NAME } from "@opentelemetry/semantic-conventions";
import { MeterProvider, PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import type { Run } from "@/domain/types";

let runsCounter: Counter | null = null;
let latency: Histogram | null = null;
let tokensCounter: Counter | null = null;
let costCounter: Counter | null = null;
let toolErrors: Counter | null = null;
let modelErrors: Counter | null = null;

function otlpEnabled(env: Record<string, string | undefined>): boolean {
  return env.OTEL_SDK_DISABLED !== "1" && Boolean(env.OTEL_EXPORTER_OTLP_ENDPOINT || env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT);
}

/** Export meters only when traces already export. Otherwise the API meter stays a no-op. */
export function startMetrics(env: Record<string, string | undefined> = process.env): void {
  if (!otlpEnabled(env)) return;
  const reader = new PeriodicExportingMetricReader({
    exporter: new OTLPMetricExporter(),
    exportIntervalMillis: 15_000,
  });
  const provider = new MeterProvider({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: env.OTEL_SERVICE_NAME || "sightform-web",
    }),
    readers: [reader],
  });
  metrics.setGlobalMeterProvider(provider);
  const meter = metrics.getMeter("sightform");
  runsCounter = meter.createCounter("sightform.runs", { description: "Terminal runs by status" });
  latency = meter.createHistogram("sightform.run.latency", { description: "Run duration", unit: "ms" });
  tokensCounter = meter.createCounter("sightform.tokens", { description: "Tokens by direction" });
  costCounter = meter.createCounter("sightform.cost", { description: "Run cost", unit: "usd" });
  toolErrors = meter.createCounter("sightform.tool.errors", { description: "Tool errors by connector and tool" });
  modelErrors = meter.createCounter("sightform.model.errors", { description: "Model calls that failed" });
}

export function recordRunFinished(run: Run): void {
  try {
    runsCounter?.add(1, { status: run.status });
    if (run.endedAt) {
      const ms = run.endedAt.getTime() - run.startedAt.getTime();
      if (Number.isFinite(ms) && ms >= 0) latency?.record(ms, { status: run.status });
    }
    if (run.tokensIn > 0) tokensCounter?.add(run.tokensIn, { direction: "in" });
    if (run.tokensOut > 0) tokensCounter?.add(run.tokensOut, { direction: "out" });
    if (run.costUsd > 0) costCounter?.add(run.costUsd);
  } catch {
    // A metrics export problem must not fail the run.
  }
}

export function recordToolError(connector: string, tool: string): void {
  try {
    toolErrors?.add(1, { connector, tool });
  } catch {
    // Ignore export failures.
  }
}

export function recordModelError(): void {
  try {
    modelErrors?.add(1);
  } catch {
    // Ignore export failures.
  }
}
