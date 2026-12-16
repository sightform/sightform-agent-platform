import { readFileSync } from "node:fs";
import type { LanguageModel } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { beforeAll, describe, expect, it } from "vitest";
import { costUsd, sumStepCosts } from "@/domain/cost";
import { APPROVAL_TIMEOUT_MESSAGE, DEFAULT_MAX_STEPS, PAUSE_ALL_MESSAGE } from "@/domain/types";
import { createMemoryStore } from "@/db/memory-store";
import { mockTurn, type ModelProvider } from "@/seams/model";
import { executeAgentRun, OUTPUT_LIMIT_NUDGE, PARTIAL_RESULTS_NOTE } from "./execute";
import { capToolResult } from "./tool-result";
import { outputLimitMessage } from "./output-tokens";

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
  it("stops a tool after its grant cap and tells the model to answer", async () => {
    const store = createMemoryStore();
    await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: false });
    const { MOCK_CONNECTOR } = await import("@/mcp/mock-server");
    await store.connectors.save(MOCK_CONNECTOR);
    const agent = await store.agents.create({
      name: "Capped",
      instructions: "Read once.",
      model: { provider: "fake", model: "fake-1" },
      tools: [{ connectorId: "mock", tool: "lookup_note", mode: "auto", maxCalls: 1 }],
      limits: { maxSteps: 4, maxUsdPerRun: 10, maxUsdPerDay: 25 },
      status: "active",
    });
    const run = await store.runs.create({ agentId: agent.id, agentVersion: agent.version, agentVersionId: agent.publishedVersionId, trigger: "manual", input: "Go" });
    let turn = 0;
    const model = new MockLanguageModelV3({
      provider: "fake",
      modelId: "fake-1",
      doGenerate: async () => {
        turn += 1;
        if (turn < 3) {
          return {
            content: [{ type: "tool-call" as const, toolCallId: `call-${turn}`, toolName: "lookup_note", input: "{\"id\":\"n1\"}" }],
            finishReason: { unified: "tool-calls" as const, raw: undefined },
            usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } },
            warnings: [],
          };
        }
        return {
          content: [{ type: "text" as const, text: "Enough." }],
          finishReason: { unified: "stop" as const, raw: undefined },
          usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } },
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
        return [];
      },
      price() {
        return { inUsdPer1M: 0, outUsdPer1M: 0 };
      },
    };
    const finished = await executeAgentRun(run.id, { store, models });
    expect(finished?.status).toBe("succeeded");
    const tools = (await store.runs.steps(run.id)).filter((step) => step.kind === "tool");
    expect(tools).toHaveLength(2);
    expect(JSON.stringify(tools[0])).toContain("Mock note");
    expect(tools[1]?.kind === "tool" && tools[1].call.error).toMatch(/budget of 1 calls for this run is used up/);
  });

  it("answers from the steps it has when the last step cannot call tools", async () => {
    const store = createMemoryStore();
    await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: false });
    const { MOCK_CONNECTOR } = await import("@/mcp/mock-server");
    await store.connectors.save(MOCK_CONNECTOR);
    const agent = await store.agents.create({
      name: "Loop",
      instructions: "Keep searching.",
      model: { provider: "fake", model: "fake-1" },
      tools: [{ connectorId: "mock", tool: "lookup_note", mode: "auto" }],
      limits: { maxSteps: 2, maxUsdPerRun: 10, maxUsdPerDay: 25 },
      status: "active",
    });
    const run = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "Go" });
    let sawTools = false;
    const model = new MockLanguageModelV3({
      provider: "fake",
      modelId: "fake-1",
      doGenerate: async (options) => {
        const offered = toolCount(options);
        if (offered > 0) sawTools = true;
        if (offered > 0) {
          return {
            content: [{ type: "tool-call" as const, toolCallId: "call-1", toolName: "lookup_note", input: "{\"id\":\"n1\"}" }],
            finishReason: { unified: "tool-calls" as const, raw: undefined },
            usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } },
            warnings: [],
          };
        }
        return {
          content: [{ type: "text" as const, text: "One note so far." }],
          finishReason: { unified: "stop" as const, raw: undefined },
          usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } },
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
        return [];
      },
      price() {
        return { inUsdPer1M: 0, outUsdPer1M: 0 };
      },
    };
    const finished = await executeAgentRun(run.id, { store, models });
    expect(sawTools).toBe(true);
    expect(finished?.status).toBe("succeeded");
    expect(finished?.error).toBeFalsy();
    expect(finished?.output).toContain("One note so far.");
    expect(finished?.output).toContain(PARTIAL_RESULTS_NOTE);
    const steps = await store.runs.steps(run.id);
    expect(steps.filter((step) => step.kind === "tool")).toHaveLength(1);
  });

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

  it("fails a second run while the agent is already in progress", async () => {
    const { store, models, calls } = await fixture({ cap: 10, price: { inUsdPer1M: 1, outUsdPer1M: 1 }, text: "Done" });
    const agent = (await store.agents.list())[0]!;
    const first = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "Hold" });
    await store.runs.claim(first.id);
    const second = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "Go" });
    const finished = await executeAgentRun(second.id, { store, models });
    expect(finished?.status).toBe("failed");
    expect(finished?.error).toMatch(/in progress/);
    expect(calls()).toBe(0);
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
      cap: 0.05,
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
    expect(calls()).toBe(3);
    const mid = JSON.stringify(await store.runs.steps(run.id));
    expect(mid).toContain("Mock note");
    expect(mid).toContain("Not granted");
    expect(mid).not.toContain('"sent":true');
    expect(mid).not.toContain("mock-secret-not-real");
    await store.approvals.decide(approvalId, { status: "approved", userId: "owner", comment: "ship it" });
    const finished = await pending;
    expect(finished?.status).toBe("succeeded");
    expect(finished?.output).toBe("Done");
    expect(finished?.costUsd).toBeGreaterThan(0);
    const after = JSON.stringify(await store.runs.steps(run.id));
    expect(after).toContain('"sent":true');
    expect(after).not.toContain("mock-secret-not-real");
    expect((await store.approvals.get(approvalId))?.comment).toBe("ship it");
    expect(calls()).toBe(4);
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
    expect(JSON.stringify(await store.runs.steps(run.id))).not.toContain('"sent":true');
    expect(calls()).toBe(3);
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

  it("runs a granted read at zero price and does not execute an ungranted tool", async () => {
    const { store, models, calls } = await fixture({ cap: 10, price: { inUsdPer1M: 0, outUsdPer1M: 0 }, text: "Done" });
    const { MOCK_CONNECTOR } = await import("@/mcp/mock-server");
    await store.connectors.save(MOCK_CONNECTOR);
    const agent = await store.agents.create({
      name: "Read",
      instructions: "Read the note.",
      model: { provider: "fake", model: "fake-1" },
      tools: [{ connectorId: "mock", tool: "lookup_note" }],
      limits: { maxSteps: DEFAULT_MAX_STEPS, maxUsdPerRun: 10, maxUsdPerDay: 25 },
    });
    const run = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "Go" });
    const finished = await executeAgentRun(run.id, { store, models });
    expect(finished?.status).toBe("succeeded");
    expect(finished?.output).toBe("Done");
    expect(finished?.costUsd).toBe(0);
    const body = JSON.stringify(await store.runs.steps(run.id));
    expect(body).toContain("Mock note");
    expect(body).toContain("Not granted");
    expect(body).not.toContain('"deleted":true');
    expect(body).not.toContain('"sent":true');
    const llm = (await store.runs.steps(run.id)).filter((step) => step.kind === "llm");
    expect(llm.length).toBeGreaterThan(0);
    expect(llm.every((step) => step.kind === "llm" && step.costUsd === 0 && step.ms >= 0)).toBe(true);
    expect(calls()).toBe(4);
  });

  it("does not call the model again when the run is already running", async () => {
    const { store, models, calls } = await fixture({ cap: 10, price: { inUsdPer1M: 0, outUsdPer1M: 0 } });
    const run = await store.runs.create({
      agentId: (await store.agents.list())[0]!.id,
      agentVersion: 1,
      trigger: "manual",
      input: "Go",
    });
    expect((await store.runs.claim(run.id))?.status).toBe("running");
    const finished = await executeAgentRun(run.id, { store, models });
    expect(calls()).toBe(0);
    expect(finished?.status).toBe("running");
  });

  it("executes two lookup calls and skips a replay of the first", async () => {
    const store = createMemoryStore();
    await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: false });
    const { MOCK_CONNECTOR } = await import("@/mcp/mock-server");
    await store.connectors.save(MOCK_CONNECTOR);
    const agent = await store.agents.create({
      name: "Twice",
      instructions: "Read twice.",
      model: { provider: "fake", model: "fake-1" },
      tools: [{ connectorId: "mock", tool: "lookup_note", mode: "auto" }],
      limits: { maxSteps: 8, maxUsdPerRun: 10, maxUsdPerDay: 25 },
    });
    const run = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "Go" });
    const script = ["a", "b", "a", "text"] as const;
    let calls = 0;
    const model = new MockLanguageModelV3({
      provider: "fake",
      modelId: "fake-1",
      doGenerate: async () => {
        const turn = script[calls] ?? "text";
        calls += 1;
        if (turn === "text") {
          return {
            content: [{ type: "text" as const, text: "Done" }],
            finishReason: { unified: "stop" as const, raw: undefined },
            usage: {
              inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
              outputTokens: { total: 1, text: 1, reasoning: 0 },
            },
            warnings: [],
          };
        }
        return {
          content: [{ type: "tool-call" as const, toolCallId: turn, toolName: "lookup_note", input: "{\"id\":\"n1\"}" }],
          finishReason: { unified: "tool-calls" as const, raw: undefined },
          usage: {
            inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 1, text: 1, reasoning: 0 },
          },
          warnings: [],
        };
      },
    });
    const models: ModelProvider = {
      id: "llamacpp",
      async getModel() {
        return model as unknown as LanguageModel;
      },
      async listModels() {
        return [{ provider: "llamacpp", model: "local" }];
      },
      price() {
        return { inUsdPer1M: 0, outUsdPer1M: 0 };
      },
    };
    const finished = await executeAgentRun(run.id, { store, models });
    expect(finished?.status).toBe("succeeded");
    expect(finished?.output).toBe("Done");
    const tools = (await store.runs.steps(run.id)).filter((step) => step.kind === "tool");
    expect(tools).toHaveLength(2);
    expect(tools.map((step) => (step.kind === "tool" ? step.call.idempotencyKey : ""))).toEqual([`${run.id}:a`, `${run.id}:b`]);
    expect(tools.every((step) => step.kind === "tool" && JSON.stringify(step.call.result).includes("Mock note"))).toBe(true);
    expect(calls).toBe(4);
  });

  it("does not execute a tool whose mode is deny", async () => {
    const store = createMemoryStore();
    await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: false });
    const agent = await store.agents.create({
      name: "Denied",
      instructions: "Do not read.",
      model: { provider: "fake", model: "fake-1" },
      tools: [{ connectorId: "mock", tool: "lookup_note", mode: "deny" }],
      limits: { maxSteps: 4, maxUsdPerRun: 10, maxUsdPerDay: 25 },
    });
    const run = await store.runs.create({ agentId: agent.id, agentVersion: agent.version, trigger: "manual", input: "Go" });
    let calls = 0;
    const model = new MockLanguageModelV3({
      provider: "fake",
      modelId: "fake-1",
      doGenerate: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            content: [{ type: "tool-call" as const, toolCallId: "nope", toolName: "lookup_note", input: "{\"id\":\"n1\"}" }],
            finishReason: { unified: "tool-calls" as const, raw: undefined },
            usage: {
              inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
              outputTokens: { total: 1, text: 1, reasoning: 0 },
            },
            warnings: [],
          };
        }
        return mockTurn({}, { text: "Done", tokensIn: 1, tokensOut: 1 });
      },
    });
    const models: ModelProvider = {
      id: "llamacpp",
      async getModel() {
        return model as unknown as LanguageModel;
      },
      async listModels() {
        return [];
      },
      price() {
        return { inUsdPer1M: 0, outUsdPer1M: 0 };
      },
    };
    const finished = await executeAgentRun(run.id, { store, models });
    expect(finished?.status).toBe("succeeded");
    const body = JSON.stringify(await store.runs.steps(run.id));
    expect(body).toContain("Denied");
    expect(body).not.toContain("Mock note");
  });

  it("stops when the agent daily cap is already spent", async () => {
    const store = createMemoryStore();
    await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: false });
    const agent = await store.agents.create({
      name: "Capped",
      instructions: "Be brief.",
      model: { provider: "fake", model: "fake-1" },
      limits: { maxSteps: 4, maxUsdPerRun: 10, maxUsdPerDay: 1 },
    });
    const earlier = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "earlier" });
    await store.runs.update(earlier.id, { status: "succeeded", costUsd: 1, endedAt: new Date() });
    let calls = 0;
    const model = new MockLanguageModelV3({
      provider: "fake",
      modelId: "fake-1",
      doGenerate: async () => {
        calls += 1;
        return mockTurn({}, { text: "nope" });
      },
    });
    const models: ModelProvider = {
      id: "mock",
      async getModel() {
        return model as unknown as LanguageModel;
      },
      async listModels() {
        return [];
      },
      price() {
        return { inUsdPer1M: 1, outUsdPer1M: 1 };
      },
    };
    const run = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "Go" });
    const finished = await executeAgentRun(run.id, { store, models });
    expect(calls).toBe(0);
    expect(finished?.status).toBe("budget_exceeded");
    expect(finished?.error).toMatch(/Agent daily cap/);
  });

  it("keeps a started run on the version it pinned after the draft changes", async () => {
    const store = createMemoryStore();
    await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: false });
    const agent = await store.agents.create({
      name: "Pinned",
      instructions: "PINNED-INSTRUCTION",
      model: { provider: "fake", model: "fake-1" },
      limits: { maxSteps: 4, maxUsdPerRun: 10, maxUsdPerDay: 25 },
    });
    const pinned = await store.versions.get(agent.publishedVersionId ?? "");
    expect(pinned?.instructions).toBe("PINNED-INSTRUCTION");
    const run = await store.runs.create({ agentId: agent.id, agentVersion: agent.version, trigger: "manual", input: "Go" });
    expect(run.agentVersionId).toBe(pinned?.id);
    await store.agents.update(agent.id, { instructions: "EDITED-INSTRUCTION" });
    expect((await store.versions.get(pinned?.id ?? ""))?.instructions).toBe("PINNED-INSTRUCTION");
    let seen = "";
    const model = new MockLanguageModelV3({
      provider: "fake",
      modelId: "fake-1",
      doGenerate: async (options) => {
        seen = JSON.stringify(options.prompt);
        return mockTurn(options, { text: "Done" });
      },
    });
    const models: ModelProvider = {
      id: "llamacpp",
      async getModel() {
        return model as unknown as LanguageModel;
      },
      async listModels() {
        return [];
      },
      price() {
        return { inUsdPer1M: 0, outUsdPer1M: 0 };
      },
    };
    const finished = await executeAgentRun(run.id, { store, models });
    expect(finished?.status).toBe("succeeded");
    expect(seen).toContain("PINNED-INSTRUCTION");
    expect(seen).not.toContain("EDITED-INSTRUCTION");
  });

  it("sends the llamacpp default, then a per-agent output cap", async () => {
    const previous = process.env.MODEL_MAX_OUTPUT_TOKENS;
    delete process.env.MODEL_MAX_OUTPUT_TOKENS;
    try {
      const store = createMemoryStore();
      await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: false });
      const seen: number[] = [];
      const model = new MockLanguageModelV3({
        provider: "fake",
        modelId: "fake-1",
        doGenerate: async (options) => {
          seen.push(options.maxOutputTokens ?? 0);
          return mockTurn(options, { text: "Done", tokensIn: 1, tokensOut: 1 });
        },
      });
      const models: ModelProvider = {
        id: "llamacpp",
        async getModel() {
          return model as unknown as LanguageModel;
        },
        async listModels() {
          return [];
        },
        price() {
          return { inUsdPer1M: 0, outUsdPer1M: 0 };
        },
      };
      const plain = await store.agents.create({
        name: "Plain",
        instructions: "Be brief.",
        model: { provider: "llamacpp", model: "local" },
        limits: { maxSteps: 4, maxUsdPerRun: 10, maxUsdPerDay: 25 },
      });
      const capped = await store.agents.create({
        name: "Capped",
        instructions: "Be brief.",
        model: { provider: "llamacpp", model: "local" },
        limits: { maxSteps: 4, maxUsdPerRun: 10, maxUsdPerDay: 25, maxOutputTokens: 1500 },
      });
      const first = await store.runs.create({ agentId: plain.id, agentVersion: plain.version, trigger: "manual", input: "Go" });
      const second = await store.runs.create({ agentId: capped.id, agentVersion: capped.version, trigger: "manual", input: "Go" });
      expect((await executeAgentRun(first.id, { store, models }))?.status).toBe("succeeded");
      expect((await executeAgentRun(second.id, { store, models }))?.status).toBe("succeeded");
      expect(seen).toEqual([2048, 1500]);
    } finally {
      if (previous === undefined) delete process.env.MODEL_MAX_OUTPUT_TOKENS;
      else process.env.MODEL_MAX_OUTPUT_TOKENS = previous;
    }
  });

  it("caps the tool result the model sees and keeps the stored result", async () => {
    const previous = process.env.TOOL_RESULT_MAX_CHARS;
    process.env.TOOL_RESULT_MAX_CHARS = "80";
    try {
      const store = createMemoryStore();
      await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: false });
      const agent = await store.agents.create({
        name: "Wide",
        instructions: "Summarize.",
        model: { provider: "fake", model: "fake-1" },
        limits: { maxSteps: 2, maxUsdPerRun: 10, maxUsdPerDay: 25 },
        status: "active",
      });
      const full = "x".repeat(500);
      const run = await store.runs.create({ agentId: agent.id, agentVersion: agent.version, trigger: "manual", input: "Go" });
      const now = new Date();
      await store.runs.appendStep(run.id, {
        kind: "tool",
        call: { connectorId: "mock", tool: "lookup_note", args: {}, result: full, ms: 1, idempotencyKey: "k", status: "succeeded" },
        startedAt: now,
        endedAt: now,
      });
      let seen = "";
      const model = new MockLanguageModelV3({
        provider: "fake",
        modelId: "fake-1",
        doGenerate: async (options) => {
          seen = JSON.stringify(options);
          return {
            content: [{ type: "text" as const, text: "Short." }],
            finishReason: { unified: "stop" as const, raw: undefined },
            usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } },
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
          return [];
        },
        price() {
          return { inUsdPer1M: 0, outUsdPer1M: 0 };
        },
      };
      expect(capToolResult(full, 80)).toMatch(/truncated, \d+ of 500 chars/);
      expect(capToolResult(full, 80).length).toBeLessThanOrEqual(80);
      const finished = await executeAgentRun(run.id, { store, models });
      expect(finished?.status).toBe("succeeded");
      expect(seen).toContain("truncated,");
      expect(seen).toContain("of 500 chars");
      expect(seen).not.toContain("x".repeat(200));
      const stored = (await store.runs.steps(run.id)).find((step) => step.kind === "tool");
      expect(stored?.kind === "tool" && stored.call.result).toBe(full);
    } finally {
      if (previous === undefined) delete process.env.TOOL_RESULT_MAX_CHARS;
      else process.env.TOOL_RESULT_MAX_CHARS = previous;
    }
  });

  it("recovers from an output limit when tool results are already stored", async () => {
    const store = createMemoryStore();
    await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: false });
    const agent = await store.agents.create({
      name: "Brief",
      instructions: "Summarize.",
      model: { provider: "llamacpp", model: "local" },
      limits: { maxSteps: 4, maxUsdPerRun: 10, maxUsdPerDay: 25, maxOutputTokens: 256 },
      status: "active",
    });
    const run = await store.runs.create({ agentId: agent.id, agentVersion: agent.version, trigger: "manual", input: "Go" });
    const now = new Date();
    await store.runs.appendStep(run.id, {
      kind: "tool",
      call: { connectorId: "mock", tool: "lookup_note", args: {}, result: "One role.", ms: 1, idempotencyKey: "k", status: "succeeded" },
      startedAt: now,
      endedAt: now,
    });
    let calls = 0;
    let secondHadTools = true;
    const model = new MockLanguageModelV3({
      provider: "fake",
      modelId: "fake-1",
      doGenerate: async (options) => {
        calls += 1;
        if (calls === 2) {
          secondHadTools = toolCount(options) > 0;
          const blob = JSON.stringify(options);
          if (!blob.includes(OUTPUT_LIMIT_NUDGE)) throw new Error("missing nudge");
        }
        return {
          content: [{ type: "text" as const, text: "" }],
          finishReason: { unified: "length" as const, raw: undefined },
          usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 256, text: 0, reasoning: 256 } },
          warnings: [],
        };
      },
    });
    const models: ModelProvider = {
      id: "llamacpp",
      async getModel() {
        return model as unknown as LanguageModel;
      },
      async listModels() {
        return [];
      },
      price() {
        return { inUsdPer1M: 0, outUsdPer1M: 0 };
      },
    };
    const finished = await executeAgentRun(run.id, { store, models });
    expect(calls).toBe(2);
    expect(secondHadTools).toBe(false);
    expect(finished?.status).toBe("succeeded");
    expect(finished?.output).toBe(PARTIAL_RESULTS_NOTE);
    expect(finished?.error).toBeFalsy();
  });

  it("fails when the model returns empty text because it hit the output limit", async () => {
    const store = createMemoryStore();
    await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: false });
    const agent = await store.agents.create({
      name: "Short",
      instructions: "Think.",
      model: { provider: "llamacpp", model: "local" },
      limits: { maxSteps: 4, maxUsdPerRun: 10, maxUsdPerDay: 25, maxOutputTokens: 256 },
    });
    const run = await store.runs.create({ agentId: agent.id, agentVersion: agent.version, trigger: "manual", input: "Go" });
    const model = new MockLanguageModelV3({
      provider: "fake",
      modelId: "fake-1",
      doGenerate: async () => ({
        content: [{ type: "text" as const, text: "" }],
        finishReason: { unified: "length" as const, raw: undefined },
        usage: {
          inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 256, text: 0, reasoning: 256 },
        },
        warnings: [],
      }),
    });
    const models: ModelProvider = {
      id: "llamacpp",
      async getModel() {
        return model as unknown as LanguageModel;
      },
      async listModels() {
        return [];
      },
      price() {
        return { inUsdPer1M: 0, outUsdPer1M: 0 };
      },
    };
    const finished = await executeAgentRun(run.id, { store, models });
    expect(finished?.status).toBe("failed");
    expect(finished?.error).toBe(outputLimitMessage(256));
    expect(finished?.output).toBeUndefined();
    const steps = await store.runs.steps(run.id);
    expect(steps.some((step) => step.kind === "error" && step.message === outputLimitMessage(256))).toBe(true);
  });
});

function toolCount(options: { tools?: unknown }): number {
  if (!options.tools) return 0;
  if (Array.isArray(options.tools)) return options.tools.length;
  return Object.keys(options.tools as object).length;
}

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
    doGenerate: async (options) => {
      calls += 1;
      if (opts.fail) throw new Error("model down");
      return mockTurn(options, { text: opts.text ?? "ok", tokensIn, tokensOut });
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
