import { readFileSync } from "node:fs";
import type { LanguageModel } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { beforeAll, describe, expect, it } from "vitest";
import { costUsd, sumStepCosts } from "@/domain/cost";
import { APPROVAL_TIMEOUT_MESSAGE, DEFAULT_MAX_STEPS, PAUSE_ALL_MESSAGE } from "@/domain/types";
import { createMemoryStore } from "@/db/memory-store";
import type { ModelProvider } from "@/seams/model";
import { executeAgentRun } from "./execute";

const exporter = new InMemorySpanExporter();
const provider = new NodeTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });

beforeAll(() => {
  try {
    provider.register();
  } catch {
    // A provider may already be registered in this worker.
  }
});

describe("agent run", () => {
  it("keeps vendor SDKs out of the runtime file", () => {
    const source = readFileSync(new URL("./execute.ts", import.meta.url), "utf8");
    expect(source.includes("@ai-sdk/")).toBe(false);
  });

  it("does not call the model when the estimate exceeds the cap", async () => {
    const { store, models, calls } = await fixture({ cap: 0.01, price: { inUsdPer1M: 1000, outUsdPer1M: 1000 } });
    const run = await store.runs.create({
      agentId: (await store.agents.list())[0]!.id,
      agentVersion: 1,
      trigger: "manual",
      input: "Go",
    });
    const finished = await executeAgentRun(run.id, { store, models });
    expect(calls()).toBe(0);
    expect(finished?.status).toBe("budget_exceeded");
    expect((await store.runs.steps(run.id)).some((step) => step.kind === "error")).toBe(true);
  });

  it("records tokens, cost, and a trace span when the call fits", async () => {
    exporter.reset();
    const price = { inUsdPer1M: 2, outUsdPer1M: 4 };
    const { store, models } = await fixture({ cap: 10, price, tokensIn: 100, tokensOut: 50, text: "Done" });
    const run = await store.runs.create({
      agentId: (await store.agents.list())[0]!.id,
      agentVersion: 1,
      trigger: "manual",
      input: "Go",
    });
    const finished = await executeAgentRun(run.id, { store, models });
    expect(finished?.status).toBe("succeeded");
    expect(finished?.output).toBe("Done");
    expect(finished?.costUsd).toBe(costUsd(100, 50, price));
    expect(finished?.tokensIn).toBe(100);
    expect(finished?.tokensOut).toBe(50);
    expect(finished?.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(finished?.traceId).not.toBe("0".repeat(32));
    const steps = await store.runs.steps(run.id);
    expect(steps).toHaveLength(1);
    expect(steps[0]?.kind).toBe("llm");
    expect(finished?.costUsd).toBe(sumStepCosts(steps));
    expect(finished?.costUsd).toBeGreaterThan(0);
    const spans = exporter.getFinishedSpans().map((span) => span.name);
    expect(spans).toContain("agent.run");
    expect(spans).toContain("llm.generate");
  });

  it("marks the run budget_exceeded when the actual cost lands over the cap", async () => {
    const { store, models, calls } = await fixture({
      cap: 0.001,
      price: { inUsdPer1M: 1, outUsdPer1M: 1 },
      tokensIn: 10,
      tokensOut: 10_000_000,
    });
    const run = await store.runs.create({
      agentId: (await store.agents.list())[0]!.id,
      agentVersion: 1,
      trigger: "manual",
      input: "Go",
    });
    const finished = await executeAgentRun(run.id, { store, models });
    expect(calls()).toBe(1);
    expect(finished?.status).toBe("budget_exceeded");
  });

  it("does not call the model once today's spend reaches the daily cap", async () => {
    const { store, models, calls } = await fixture({ cap: 1, price: { inUsdPer1M: 1, outUsdPer1M: 1 } });
    const agent = (await store.agents.list())[0]!;
    const earlier = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "earlier" });
    await store.runs.update(earlier.id, { status: "succeeded", costUsd: 25, endedAt: new Date() });
    const run = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "Go" });
    const finished = await executeAgentRun(run.id, { store, models });
    expect(calls()).toBe(0);
    expect(finished?.status).toBe("budget_exceeded");
    expect(finished?.costUsd).toBe(0);
    expect(finished?.error).toBe("Daily cap of $25.00 is reached ($25.00 spent today). This run was not started.");
  });

  it("calls a granted tool, denies an ungranted one, and resumes after approval", async () => {
    const { store, models, calls } = await fixture({ cap: 10, price: { inUsdPer1M: 5, outUsdPer1M: 15 }, text: "Done" });
    const { MOCK_CONNECTOR } = await import("@/mcp/mock-server");
    const { createEnvSecretStore } = await import("@/seams/secrets");
    await store.connectors.save(MOCK_CONNECTOR);
    const agent = await store.agents.create({
      name: "Tools",
      instructions: "Use tools.",
      model: { provider: "fake", model: "fake-1" },
      tools: [
        { connectorId: "mock", tool: "lookup_note" },
        { connectorId: "mock", tool: "send_note" },
      ],
      limits: { maxSteps: DEFAULT_MAX_STEPS, maxUsdPerRun: 10, maxUsdPerDay: 25 },
    });
    const secrets = createEnvSecretStore({ MOCK_CONNECTOR_SECRET: "mock-secret-not-real" });
    const run = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "Go" });
    const pending = executeAgentRun(run.id, { store, models, secrets, timeoutMs: 2000 });
    let approvalId = "";
    for (let i = 0; i < 40 && !approvalId; i += 1) {
      approvalId = (await store.approvals.forRun(run.id)).find((item) => item.status === "pending")?.id ?? "";
      if (!approvalId) await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(approvalId).not.toBe("");
    expect((await store.runs.get(run.id))?.status).toBe("waiting_approval");
    expect(calls()).toBe(0);
    const mid = JSON.stringify(await store.runs.steps(run.id));
    expect(mid).toContain("Mock note");
    expect(mid).toContain("Not granted");
    expect(mid).not.toContain("mock-secret-not-real");
    await store.approvals.decide(approvalId, { status: "approved", userId: "owner", comment: "ship it" });
    const finished = await pending;
    expect(finished?.status).toBe("succeeded");
    expect(finished?.output).toBe("Done");
    const after = JSON.stringify(await store.runs.steps(run.id));
    expect(after).toContain('"sent":true');
    expect(after).not.toContain("mock-secret-not-real");
    expect((await store.approvals.get(approvalId))?.comment).toBe("ship it");
    expect(calls()).toBe(1);
  });

  it("denies the run when the approval wait times out", async () => {
    const { store, models, calls } = await fixture({ cap: 10, price: { inUsdPer1M: 1, outUsdPer1M: 1 }, text: "Done" });
    const { MOCK_CONNECTOR } = await import("@/mcp/mock-server");
    await store.connectors.save(MOCK_CONNECTOR);
    const agent = await store.agents.create({
      name: "Timeout",
      instructions: "Use tools.",
      model: { provider: "fake", model: "fake-1" },
      tools: [{ connectorId: "mock", tool: "send_note" }],
      limits: { maxSteps: DEFAULT_MAX_STEPS, maxUsdPerRun: 10, maxUsdPerDay: 25 },
    });
    const run = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "Go" });
    const finished = await executeAgentRun(run.id, { store, models, timeoutMs: 30 });
    expect(finished?.status).toBe("failed");
    expect(finished?.error).toBe(APPROVAL_TIMEOUT_MESSAGE);
    expect((await store.approvals.forRun(run.id))[0]?.status).toBe("expired");
    expect(calls()).toBe(0);
  });

  it("does not call the model when pause-all is on", async () => {
    const { store, models, calls } = await fixture({ cap: 10, price: { inUsdPer1M: 1, outUsdPer1M: 1 } });
    const org = await store.org.get();
    await store.org.save({ ...org!, paused: true });
    const run = await store.runs.create({
      agentId: (await store.agents.list())[0]!.id,
      agentVersion: 1,
      trigger: "manual",
      input: "Go",
    });
    const finished = await executeAgentRun(run.id, { store, models });
    expect(calls()).toBe(0);
    expect(finished?.status).toBe("cancelled");
    expect(finished?.error).toBe(PAUSE_ALL_MESSAGE);
  });

  it("records a failed run when the model throws", async () => {
    const { store, models } = await fixture({ cap: 10, price: { inUsdPer1M: 1, outUsdPer1M: 1 }, fail: true });
    const run = await store.runs.create({
      agentId: (await store.agents.list())[0]!.id,
      agentVersion: 1,
      trigger: "manual",
      input: "Go",
    });
    const finished = await executeAgentRun(run.id, { store, models });
    expect(finished?.status).toBe("failed");
    expect(finished?.error).toMatch(/model down/);
  });

  it("records a failed run when the provider cannot be reached", async () => {
    const { store, models } = await fixture({ cap: 10, price: { inUsdPer1M: 1, outUsdPer1M: 1 } });
    models.getModel = async () => {
      throw new Error("llama.cpp server is unreachable at http://host.docker.internal:8090/v1 (LLAMACPP_BASE_URL).");
    };
    const run = await store.runs.create({
      agentId: (await store.agents.list())[0]!.id,
      agentVersion: 1,
      trigger: "manual",
      input: "Go",
    });
    const finished = await executeAgentRun(run.id, { store, models });
    expect(finished?.status).toBe("failed");
    expect(finished?.error).toMatch(/LLAMACPP_BASE_URL/);
  });
});

async function fixture(opts: {
  cap: number;
  price: { inUsdPer1M: number; outUsdPer1M: number };
  tokensIn?: number;
  tokensOut?: number;
  text?: string;
  fail?: boolean;
}) {
  const store = createMemoryStore();
  await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: opts.cap, traceRetentionDays: 14, paused: false });
  await store.agents.create({
    name: "Tester",
    instructions: "Be brief.",
    model: { provider: "fake", model: "fake-1" },
    limits: { maxSteps: DEFAULT_MAX_STEPS, maxUsdPerRun: opts.cap, maxUsdPerDay: 25 },
    status: "active",
  });
  let calls = 0;
  const tokensIn = opts.tokensIn ?? 10;
  const tokensOut = opts.tokensOut ?? 5;
  const model = new MockLanguageModelV3({
    provider: "fake",
    modelId: "fake-1",
    doGenerate: async () => {
      calls += 1;
      if (opts.fail) throw new Error("model down");
      return {
        content: [{ type: "text", text: opts.text ?? "ok" }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: { total: tokensIn, noCache: tokensIn, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: tokensOut, text: tokensOut, reasoning: 0 },
        },
        warnings: [],
      };
    },
  });
  const models: ModelProvider = {
    id: "mock",
    async getModel() {
      return model as unknown as LanguageModel;
    },
    async listModels() {
      return [{ provider: "fake", model: "fake-1" }];
    },
    price() {
      return opts.price;
    },
  };
  return { store, models, calls: () => calls };
}
