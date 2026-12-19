import type { LanguageModel } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { createMemoryStore } from "@/db/memory-store";
import type { Connector } from "@/domain/types";
import { createEnvSecretStore } from "@/seams/secrets";
import type { ModelProvider } from "@/seams/model";
import { executeAgentRun } from "@/runtime/execute";
import { startOAuthFixture } from "./oauth-fixture";
import { completeSignIn, connectorBearer, createPkce, needsSignInMessage, prepareSignIn, requestOrigin, tokenSecretKey } from "./oauth";

describe("MCP OAuth", () => {
  it("discovers metadata, registers a client, checks PKCE, and exchanges a code", async () => {
    const fixture = await startOAuthFixture();
    try {
      const secrets = createEnvSecretStore({});
      const pair = createPkce();
      expect(pair.challenge).toBe(createHash("sha256").update(pair.verifier).digest("base64url"));
      const connector: Connector = {
        id: "wiki",
        name: "Wiki",
        url: fixture.mcpUrl,
        authType: "oauth",
        tools: [],
        status: "needs_signin",
      };
      const prepared = await prepareSignIn({
        connector,
        redirectUri: "http://127.0.0.1:9/api/connectors/oauth/callback",
        secrets,
      });
      expect(prepared.oauth.clientId).toMatch(/^client-/);
      const started = await fetch(prepared.authorizationUrl, { redirect: "manual" });
      expect(started.status).toBe(302);
      const back = new URL(started.headers.get("location") || "http://127.0.0.1/");
      const done = await completeSignIn({
        state: back.searchParams.get("state"),
        code: back.searchParams.get("code"),
        oauthError: null,
        secrets,
      });
      expect(done.connectorId).toBe("wiki");
      expect(fixture.resourceOnAuthorize).toBe(true);
      expect(fixture.resourceOnToken).toBe(true);
      const bearer = await connectorBearer({ ...connector, oauth: prepared.oauth }, secrets);
      const stored = JSON.parse(await secrets.get({ key: tokenSecretKey("wiki") })) as { accessToken: string; refreshToken: string };
      expect(bearer).toBe(stored.accessToken);
      await expect(completeSignIn({ state: "not-the-state", code: "x", oauthError: null, secrets })).rejects.toThrow(/state did not match/);
    } finally {
      await fixture.close();
    }
  });

  it("refreshes an access token and stops when the refresh token is revoked", async () => {
    const fixture = await startOAuthFixture();
    try {
      const secrets = createEnvSecretStore({});
      const connector: Connector = { id: "wiki", name: "Wiki", url: fixture.mcpUrl, authType: "oauth", tools: [], status: "needs_signin" };
      const prepared = await prepareSignIn({ connector, redirectUri: "http://127.0.0.1:9/callback", secrets });
      const started = await fetch(prepared.authorizationUrl, { redirect: "manual" });
      const back = new URL(started.headers.get("location") || "http://127.0.0.1/");
      await completeSignIn({ state: back.searchParams.get("state"), code: back.searchParams.get("code"), oauthError: null, secrets });
      const signedIn = { ...connector, oauth: prepared.oauth };
      const first = await connectorBearer(signedIn, secrets);
      const refreshed = await connectorBearer(signedIn, secrets, { forceRefresh: true });
      expect(refreshed).toBeTruthy();
      expect(refreshed).not.toBe(first);
      const stored = JSON.parse(await secrets.get({ key: tokenSecretKey("wiki") })) as { refreshToken: string };
      await fetch(`${fixture.origin}/revoke`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: stored.refreshToken, token_type_hint: "refresh_token" }),
      });
      expect(await connectorBearer(signedIn, secrets, { forceRefresh: true })).toBeNull();
    } finally {
      await fixture.close();
    }
  });

  it("falls back to OpenID metadata when the RFC 8414 document is missing", async () => {
    const fixture = await startOAuthFixture({ oidcFallback: true });
    try {
      const secrets = createEnvSecretStore({});
      const connector: Connector = { id: "wiki", name: "Wiki", url: fixture.mcpUrl, authType: "oauth", tools: [], status: "needs_signin" };
      const prepared = await prepareSignIn({ connector, redirectUri: "http://127.0.0.1:9/callback", secrets });
      expect(prepared.oauth.authorizationEndpoint).toContain("/authorize");
    } finally {
      await fixture.close();
    }
  });

  it("fails a run that hits a connector needing sign-in", async () => {
    const store = createMemoryStore();
    await store.org.save({ name: "Sightform", dailyCapUsd: 25, defaultRunCapUsd: 5, traceRetentionDays: 14, paused: false });
    await store.connectors.save({
      id: "wiki",
      name: "Wiki",
      url: "https://mcp.example.test/mcp",
      authType: "oauth",
      oauth: { clientId: "manual", tokenEndpoint: "https://mcp.example.test/token", resource: "https://mcp.example.test/mcp" },
      tools: [{ name: "ask", description: "Ask", untrusted: true }],
      status: "needs_signin",
    });
    const agent = await store.agents.create({
      name: "Reader",
      instructions: "Read.",
      model: { provider: "fake", model: "fake-1" },
      tools: [{ connectorId: "wiki", tool: "ask", mode: "auto" }],
      limits: { maxSteps: 4, maxUsdPerRun: 5, maxUsdPerDay: 25 },
      status: "active",
    });
    const run = await store.runs.create({ agentId: agent.id, agentVersion: 1, trigger: "manual", input: "Go" });
    const finished = await executeAgentRun(run.id, { store, models: callingModel(), wait: "return", secrets: createEnvSecretStore({}) });
    expect(finished?.status).toBe("failed");
    expect(finished?.error).toBe(needsSignInMessage("Wiki"));
  });
});

describe("request origin", () => {
  it("uses the browser host when APP_ORIGIN is unset or empty", () => {
    const previous = process.env.APP_ORIGIN;
    const request = new Request("http://localhost:3000/login", { headers: { host: "192.168.1.42:3000" } });
    try {
      delete process.env.APP_ORIGIN;
      expect(requestOrigin(request)).toBe("http://192.168.1.42:3000");
      process.env.APP_ORIGIN = "";
      expect(requestOrigin(request)).toBe("http://192.168.1.42:3000");
      process.env.APP_ORIGIN = "https://agents.example.com";
      expect(requestOrigin(request)).toBe("https://agents.example.com");
    } finally {
      if (previous === undefined) delete process.env.APP_ORIGIN;
      else process.env.APP_ORIGIN = previous;
    }
  });
});

function callingModel(): ModelProvider {
  const model = new MockLanguageModelV3({
    provider: "fake",
    modelId: "fake-1",
    doGenerate: async () => ({
      content: [{ type: "tool-call" as const, toolCallId: "call_ask", toolName: "wiki__ask", input: "{}" }],
      finishReason: { unified: "tool-calls" as const, raw: undefined },
      usage: {
        inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 5, text: 5, reasoning: 0 },
      },
      warnings: [],
    }),
  });
  return {
    id: "mock",
    async getModel() {
      return model as unknown as LanguageModel;
    },
    async listModels() {
      return [{ provider: "fake", model: "fake-1" }];
    },
    price() {
      return { inUsdPer1M: 0, outUsdPer1M: 0 };
    },
  };
}
