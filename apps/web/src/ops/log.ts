import { redactText } from "@/gateway/redact";

export type LogLevel = "info" | "warn" | "error";

export interface LogFields {
  level: LogLevel;
  msg: string;
  run_id?: string;
  agent_id?: string;
  trace_id?: string;
  step?: string;
  tool?: string;
  /** Span name. Set on span log lines. */
  name?: string;
  /** Span length in milliseconds. Set on span log lines. */
  duration_ms?: string;
}

/** One line. JSON unless LOG_FORMAT=pretty. Secrets are stripped before the line is returned. */
export function formatLogLine(fields: LogFields, env: Record<string, string | undefined> = process.env): string {
  const body: Record<string, string> = {
    level: fields.level,
    msg: fields.msg,
  };
  if (fields.run_id) body.run_id = fields.run_id;
  if (fields.agent_id) body.agent_id = fields.agent_id;
  if (fields.trace_id) body.trace_id = fields.trace_id;
  if (fields.step) body.step = fields.step;
  if (fields.tool) body.tool = fields.tool;
  if (fields.name) body.name = fields.name;
  if (fields.duration_ms) body.duration_ms = fields.duration_ms;
  const pretty = env.LOG_FORMAT === "pretty";
  const line = pretty
    ? [body.level, body.msg, ...Object.entries(body).filter(([key]) => key !== "level" && key !== "msg").map(([key, value]) => `${key}=${value}`)].join(" ")
    : JSON.stringify(body);
  return redactText(line);
}

export function logEvent(fields: LogFields): void {
  const line = formatLogLine(fields);
  if (fields.level === "error") console.error(line);
  else if (fields.level === "warn") console.warn(line);
  else console.info(line);
}
