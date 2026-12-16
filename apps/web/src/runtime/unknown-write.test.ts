import type { LanguageModel } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { afterEach, describe, expect, it } from "vitest";
import { GMAIL_TOOLS } from "@/gmail/gmail";
import { startGmailFixture } from "@/gmail/fixture";
import { createMemoryStore } from "@/db/memory-store";
import { tokenSecretKey } from "@/mcp/oauth";
import { createEnvSecretStore, type SecretStore } from "@/seams/secrets";
import type { ModelProvider } from "@/seams/model";
import type { Store } from "@/seams/store";
import { ProcessDied, executeAgentRun } from "./execute";

const ENV_KEYS = ["GMAIL_API_BASE", "GMAIL_TOKEN_URL", "GMAIL_AUTH_URL", "GMAIL_REVOKE_URL", "GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET"] as const;

describe("unknown-outcome writes", () => {
  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
  });

  it("does not create a second Gmail draft when the process dies before the outcome is stored", async () => {
    const fixture = await startGmailFixture();
    rememberEnv();
    pointAt(fixture.origin);
    try {
      const { store, secrets, connectorId } = await readyStore();
      await secrets.set(
        { key: tokenSecretKey(connectorId) },
        JSON.stringify({ accessToken: "access-test-token", refreshToken: "refresh-test-token", expiresAt: Date.now() + 3_600_000 }),
      );
      const runId = await armRun(store, connectorId, "create_draft");
      await expect(
        executeAgentRun(runId, {
          store,
          models: scripted(connectorId, "create_draft"),
          secrets,
          afterExternalCall: () => {
            throw new ProcessDied();
          },
        }),
      ).rejects.toBeInstanceOf(ProcessDied);
      expect(fixture.draftPosts).toBe(1);
      const open = (await store.runs.steps(runId)).find((step) => step.kind === "tool");
      expect(open?.kind === "tool" && open.call.status).toBe("in_progress");
      const replayed = await executeAgentRun(runId, { store, models: scripted(connectorId, "create_draft"), secrets });
      expect(replayed?.status).toBe("outcome_unknown");
      expect(fixture.draftPosts).toBe(1);
      const closed = (await store.runs.steps(runId)).find((step) => step.kind === "tool");
      expect(closed?.kind === "tool" && closed.call.status).toBe("outcome_unknown");
    } finally {
      await fixture.close();
    }
  });

  it("retries a read when no outcome was stored", async () => {
    const fixture = await startGmailFixture();
    rememberEnv();
    pointAt(fixture.origin);
    try {
      const { store, secrets, connectorId } = await readyStore();
      await secrets.set(
        { key: tokenSecretKey(connectorId) },
        JSON.stringify({ accessToken: "access-test-token", refreshToken: "refresh-test-token", expiresAt: Date.now() + 3_600_000 }),
      );
      const runId = await armRun(store, connectorId, "list_drafts");
      const gate = { armed: true };
      await expect(
        executeAgentRun(runId, {
          store,
          models: scripted(connectorId, "list_drafts"),
          secrets,
          afterExternalCall: () => {
            if (!gate.armed) return;
            gate.armed = false;
            throw new ProcessDied();
          },
        }),
      ).rejects.toBeInstanceOf(ProcessDied);
      expect(fixture.listGets).toBe(1);
      expect((await store.runs.steps(runId)).some((step) => step.kind === "tool")).toBe(false);
      await store.runs.update(runId, { status: "queued" });
      const finished = await executeAgentRun(runId, { store, models: scripted(connectorId, "list_drafts"), secrets });
      expect(finished?.status).toBe("succeeded");
      expect(fixture.listGets).toBe(2);
    } finally {
      await fixture.close();
    }
  });
});

function rememberEnv(): void {
  for (const key of ENV_KEYS) previousEnv[key] = process.env[key];
}

const previousEnv: Record<string, string | undefined> = {};

function pointAt(origin: string): void {
  process.env.GMAIL_API_BASE = origin;
  process.env.GMAIL_TOKEN_URL = `${origin}/token`;
  process.env.GMAIL_AUTH_URL = `${origin}/authorize`;
  process.env.GMAIL_REVOKE_URL = `${origin}/revoke`;
  process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client";
  process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-secret-value";
}

async function readyStore(): Promise<{ store: Store; secrets: SecretStore; connectorId: string }> {
  const store = createMemoryStore();
  await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 1, traceRetentionDays: 14, paused: false });
  const connectorId = "gmail-box";
  await store.connectors.save({
    id: connectorId,
    name: "Gmail",
    url: "https://gmail.googleapis.com",
    kind: "gmail",
    authType: "oauth",
    status: "ok",
    tools: GMAIL_TOOLS,
  });
  return { store, secrets: createEnvSecretStore({}), connectorId };
}

async function armRun(store: Store, connectorId: string, tool: string): Promise<string> {
  const agent = await store.agents.create({
    name: "Drafter",
    instructions: "Save one draft.",
    model: { provider: "fake", model: "fake-1" },
    tools: [{ connectorId, tool, mode: "auto" }],
    limits: { maxSteps: 4, maxUsdPerRun: 10, maxUsdPerDay: 25 },
  });
  const run = await store.runs.create({ agentId: agent.id, agentVersion: agent.version, trigger: "manual", input: "Go" });
  return run.id;
}

function scripted(connectorId: string, tool: string): ModelProvider {
  let calls = 0;
  const model = new MockLanguageModelV3({
    provider: "fake",
    modelId: "fake-1",
    doGenerate: async () => {
      calls += 1;
      if (calls === 1) {
        return {
          content: [
            {
              type: "tool-call" as const,
              toolCallId: "call-1",
              toolName: `${connectorId}__${tool}`,
              input: JSON.stringify({ to: "ada@example.com", subject: "Hello", body: "Draft body" }),
            },
          ],
          finishReason: { unified: "tool-calls" as const, raw: undefined },
          usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } },
          warnings: [],
        };
      }
      return {
        content: [{ type: "text" as const, text: "Done" }],
        finishReason: { unified: "stop" as const, raw: undefined },
        usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } },
        warnings: [],
      };
    },
  });
  return {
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
}
