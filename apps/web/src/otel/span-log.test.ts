import { afterEach, describe, expect, it } from "vitest";
import { noteSecret, resetNotedSecrets } from "@/gateway/redact";
import { logSpans } from "./span-log";

describe("span logging", () => {
  afterEach(() => {
    resetNotedSecrets();
  });

  it("emits exactly one line per span", () => {
    noteSecret("span-secret-value-xxxx");
    const lines: string[] = [];
    const original = console.info;
    console.info = (line?: unknown) => {
      if (typeof line === "string") lines.push(line);
    };
    try {
      logSpans([
        { name: "GET /ops", traceId: "abc", durationMs: 15 },
        { name: "agent.run\nspan-secret-value-xxxx", traceId: "def", durationMs: 40 },
      ]);
    } finally {
      console.info = original;
    }
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line.includes("\n")).toBe(false);
      expect(JSON.parse(line)).toMatchObject({ level: "info", msg: "span" });
    }
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({ trace_id: "abc", name: "GET /ops", duration_ms: "15" });
    expect(JSON.parse(lines[1] ?? "")).toMatchObject({ trace_id: "def", duration_ms: "40" });
    expect(lines[1]).not.toContain("span-secret-value-xxxx");
    expect(lines[1]).toContain("[redacted]");
  });
});
