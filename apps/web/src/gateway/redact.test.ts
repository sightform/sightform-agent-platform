import { afterEach, describe, expect, it } from "vitest";
import { createMemoryStore } from "@/db/memory-store";
import { RedactingSpanProcessor } from "@/otel/redact-spans";
import { installRedactingConsole, noteSecret, redactValue, resetNotedSecrets } from "./redact";

const secrets = {
  connector: "connector-token-not-real-aaa",
  access: "oauth-access-token-not-real",
  refresh: "oauth-refresh-token-not-real",
  client: "oauth-client-secret-not-real",
  auth: "auth-secret-value-not-real-32",
  model: "sk-provider-key-not-real-xxxx",
};

describe("secret redaction boundary", () => {
  afterEach(() => {
    resetNotedSecrets();
  });

  it("strips every known secret from steps, run errors, logs, and spans", async () => {
    noteSecret(secrets.connector);
    noteSecret(JSON.stringify({ accessToken: secrets.access, refreshToken: secrets.refresh, clientSecret: secrets.client }));
    noteSecret(secrets.auth);
    noteSecret(secrets.model);

    const store = createMemoryStore();
    await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: false });
    const agent = await store.agents.create({
      name: "Tester",
      instructions: "Be brief.",
      model: { provider: "mock", model: "mock" },
      limits: { maxSteps: 2, maxUsdPerRun: 1, maxUsdPerDay: 25 },
    });
    const run = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "go" });
    const planted = Object.values(secrets).join(" ");
    await store.runs.appendStep(run.id, {
      kind: "llm",
      model: { provider: "mock", model: "mock" },
      tokensIn: 1,
      tokensOut: 1,
      costUsd: 0,
      text: planted,
      input: planted,
      ms: 1,
      startedAt: new Date(),
      endedAt: new Date(),
    });
    await store.runs.appendStep(run.id, {
      kind: "tool",
      call: {
        connectorId: "mock",
        tool: "lookup_note",
        args: { leak: secrets.connector },
        result: secrets.access,
        error: secrets.refresh,
        ms: 1,
        idempotencyKey: "k",
      },
      startedAt: new Date(),
      endedAt: new Date(),
    });
    await store.runs.appendStep(run.id, {
      kind: "error",
      message: secrets.client,
      ms: 0,
      startedAt: new Date(),
      endedAt: new Date(),
    });
    await store.runs.update(run.id, { error: secrets.auth, output: secrets.model });

    const stored = JSON.stringify({
      steps: await store.runs.steps(run.id),
      run: await store.runs.get(run.id),
    });
    for (const secret of Object.values(secrets)) expect(stored).not.toContain(secret);
    expect(stored).toContain("[redacted]");

    const lines: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      lines.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "));
    };
    installRedactingConsole();
    console.error(`log ${secrets.model} ${secrets.connector}`);
    console.error = original;
    expect(lines.join("\n")).not.toContain(secrets.model);
    expect(lines.join("\n")).not.toContain(secrets.connector);
    expect(lines.join("\n")).toContain("[redacted]");

    const attributes: Record<string, unknown> = { leak: `${secrets.access} ${secrets.client}` };
    new RedactingSpanProcessor().onEnd({ attributes } as never);
    const exported = JSON.stringify(attributes);
    expect(exported).not.toContain(secrets.access);
    expect(exported).not.toContain(secrets.client);
    expect(exported).toContain("[redacted]");
  });

  it("redacts a single planted value without a global list", () => {
    expect(redactValue({ leak: secrets.connector }, [secrets.connector])).toEqual({ leak: "[redacted]" });
  });
});
