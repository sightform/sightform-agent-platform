import { afterEach, describe, expect, it } from "vitest";
import { MockLanguageModelV3 } from "ai/test";
import type { LanguageModel } from "ai";
import { createMemoryStore } from "@/db/memory-store";
import { DEFAULT_MAX_STEPS } from "@/domain/types";
import { executeAgentRun } from "@/runtime/execute";
import { createEnvSecretStore } from "@/seams/secrets";
import type { ModelProvider } from "@/seams/model";
import { mergeSyncedTools, syncStreamableHttp } from "./http-client";
import { startMcpFixture } from "./test-server";

const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (closers.length) await closers.pop()?.();
  delete process.env.MCP_CALL_TIMEOUT_MS;
});

describe("streamable HTTP MCP", () => {
  it("keeps an owner effect override across a sync", () => {
    const merged = mergeSyncedTools(
      [{ name: "ask", description: "old", effectOverride: "read-only", allowed: false }],
      [{ name: "ask", description: "Ask", untrusted: true, allowed: true }],
    );
    expect(merged[0]).toMatchObject({ description: "Ask", untrusted: true, allowed: false, effectOverride: "read-only" });
  });

  it("syncs tools, runs a granted read, holds a destructive call, hides a disallowed tool, and redacts the secret", async () => {
    const token = "mcp-secret-not-real";
    const fixture = await startMcpFixture(token);
    closers.push(fixture.close);
    const synced = await syncStreamableHttp(fixture.url, token);
    expect(synced.error).toBeUndefined();
    const names = synced.tools?.map((tool) => tool.name).sort();
    expect(names).toEqual(["charge_card", "hang", "private_note", "read_article", "search_jobs"]);
    expect(synced.tools?.find((tool) => tool.name === "search_jobs")).toMatchObject({ readOnlyHint: true, untrusted: true });
    expect(synced.tools?.every((tool) => tool.untrusted === true)).toBe(true);
    expect(synced.tools?.find((tool) => tool.name === "charge_card")?.destructiveHint).toBe(true);

    const store = createMemoryStore();
    await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: false });
    const tools = (synced.tools ?? []).map((tool) => (tool.name === "private_note" ? { ...tool, allowed: false } : tool));
    const connector = await store.connectors.save({
      id: "jobs",
      name: "Jobs",
      url: fixture.url,
      authSecret: { key: "MCP_FIXTURE_TOKEN" },
      tools,
      status: "ok",
      lastSyncAt: new Date(),
    });
    const agent = await store.agents.create({
      name: "Scout",
      instructions: "Use the jobs tools.",
      model: { provider: "fake", model: "fake-1" },
      tools: [
        { connectorId: connector.id, tool: "search_jobs", mode: "auto" },
        { connectorId: connector.id, tool: "charge_card" },
        { connectorId: connector.id, tool: "private_note", mode: "auto" },
      ],
      limits: { maxSteps: DEFAULT_MAX_STEPS, maxUsdPerRun: 10, maxUsdPerDay: 25 },
    });
    const run = await store.runs.create({ agentId: agent.id, agentVersion: agent.version, trigger: "manual", input: "Go" });
    let offered: string[] = [];
    let calls = 0;
    const model = new MockLanguageModelV3({
      provider: "fake",
      modelId: "fake-1",
      doGenerate: async (options) => {
        offered = (options.tools ?? []).map((tool) => tool.name);
        calls += 1;
        const name = calls === 1 ? "jobs__search_jobs" : "jobs__charge_card";
        return {
          content: [{ type: "tool-call" as const, toolCallId: `call-${calls}`, toolName: name, input: calls === 1 ? "{\"query\":\"nurse\"}" : "{\"amount\":5}" }],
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
        return [];
      },
      price() {
        return { inUsdPer1M: 0, outUsdPer1M: 0 };
      },
    };
    const finished = await executeAgentRun(run.id, {
      store,
      models,
      secrets: createEnvSecretStore({ MCP_FIXTURE_TOKEN: token }),
      wait: "return",
    });
    expect(offered.some((name) => name.endsWith("private_note"))).toBe(false);
    expect(offered).toContain("jobs__search_jobs");
    expect(offered).toContain("jobs__charge_card");
    expect(finished?.status).toBe("waiting_approval");
    const body = JSON.stringify(await store.runs.steps(run.id));
    expect(body).toContain("nurse");
    expect(body).not.toContain(token);
    expect(body).toContain("[redacted]");
    expect(body).not.toContain('"charged":true');
    const approval = (await store.approvals.forRun(run.id)).find((item) => item.tool === "charge_card");
    expect(approval?.status).toBe("pending");
    expect(calls).toBe(2);
  });

  it("records an error step when a tool call times out", async () => {
    const token = "mcp-secret-not-real";
    const fixture = await startMcpFixture(token);
    closers.push(fixture.close);
    process.env.MCP_CALL_TIMEOUT_MS = "200";
    const store = createMemoryStore();
    await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: false });
    await store.connectors.save({
      id: "jobs",
      name: "Jobs",
      url: fixture.url,
      authSecret: { key: "MCP_FIXTURE_TOKEN" },
      tools: [{ name: "hang", description: "Does not return", readOnlyHint: true, untrusted: true, allowed: true }],
      status: "ok",
    });
    const agent = await store.agents.create({
      name: "Hang",
      instructions: "Call hang.",
      model: { provider: "fake", model: "fake-1" },
      tools: [{ connectorId: "jobs", tool: "hang", mode: "auto" }],
      limits: { maxSteps: 4, maxUsdPerRun: 10, maxUsdPerDay: 25 },
    });
    const run = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "Go" });
    let calls = 0;
    const model = new MockLanguageModelV3({
      provider: "fake",
      modelId: "fake-1",
      doGenerate: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            content: [{ type: "tool-call" as const, toolCallId: "slow", toolName: "jobs__hang", input: "{}" }],
            finishReason: { unified: "tool-calls" as const, raw: undefined },
            usage: {
              inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
              outputTokens: { total: 1, text: 1, reasoning: 0 },
            },
            warnings: [],
          };
        }
        return {
          content: [{ type: "text" as const, text: "Stopped" }],
          finishReason: { unified: "stop" as const, raw: undefined },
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
        return [];
      },
      price() {
        return { inUsdPer1M: 0, outUsdPer1M: 0 };
      },
    };
    const finished = await executeAgentRun(run.id, {
      store,
      models,
      secrets: createEnvSecretStore({ MCP_FIXTURE_TOKEN: token }),
    });
    expect(finished?.status).toBe("succeeded");
    const body = JSON.stringify(await store.runs.steps(run.id));
    expect(body).toContain("MCP call timed out after 200ms");
  });
});
