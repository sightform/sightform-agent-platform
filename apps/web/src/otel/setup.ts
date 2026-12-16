import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { ATTR_SERVICE_NAME } from "@opentelemetry/semantic-conventions";
import {
  BatchSpanProcessor,
  NoopSpanProcessor,
  SimpleSpanProcessor,
  type SpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { installRedactingConsole, noteEnvSecrets } from "@/gateway/redact";
import { startMetrics } from "@/otel/metrics";
import { RedactingSpanProcessor } from "@/otel/redact-spans";
import { JsonLineSpanExporter } from "@/otel/span-log";

let started = false;

/** Registers a tracer so spans created in the app have real trace ids. */
export function startTelemetry(): void {
  if (started || process.env.OTEL_SDK_DISABLED === "1") return;
  started = true;
  noteEnvSecrets();
  installRedactingConsole();
  startMetrics();
  const processors: SpanProcessor[] = [new RedactingSpanProcessor()];
  if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT || process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT) {
    processors.push(new BatchSpanProcessor(new OTLPTraceExporter()));
  }
  if (process.env.OTEL_LOG_SPANS === "1") {
    processors.push(new SimpleSpanProcessor(new JsonLineSpanExporter()));
  }
  if (processors.length === 0) processors.push(new NoopSpanProcessor());
  const provider = new NodeTracerProvider({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: process.env.OTEL_SERVICE_NAME || "sightform-web",
    }),
    spanProcessors: processors,
  });
  provider.register();
}
