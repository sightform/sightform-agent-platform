import { describe, expect, it } from "vitest";
import { createEnvSecretStore } from "./secrets";
import {
  checkModelHealth,
  createModelProvider,
  DEFAULT_LLAMACPP_BASE_URL,
  llamaCppBaseUrl,
  MOCK_TEXT,
  mockTurn,
  builderModels,
  readModelList,
} from "./model";

describe("ModelProvider", () => {
  it("mock lists a model, prices it, and does not need a key", async () => {
    const models = createModelProvider(createEnvSecretStore({}), { MODEL_PROVIDER: "mock" });
    expect(models.id).toBe("mock");
    await expect(models.listModels()).resolves.toEqual([{ provider: "mock", model: "mock-small" }]);
    expect(models.price({ provider: "mock", model: "mock-small" }).outUsdPer1M).toBeGreaterThan(0);
    const model = await models.getModel({ provider: "mock", model: "mock-small" });
    expect(typeof model === "string" ? model : model.modelId).toBe("mock-small");
    expect(MOCK_TEXT.length).toBeGreaterThan(0);
  });

  it("keeps mock in the builder list after the agent model changes", () => {
    const listed = [{ provider: "llamacpp", model: "local" }];
    const options = builderModels(listed, { provider: "llamacpp", model: "local" });
    expect(options).toEqual([
      { provider: "llamacpp", model: "local" },
      { provider: "mock", model: "mock-small" },
    ]);
  });

  it("emits the demo tool calls, then text once each tool has a result", () => {
    const first = mockTurn({ tools: [{ name: "lookup_note" }], prompt: [] });
    expect(first.content[0]).toMatchObject({ type: "tool-call", toolName: "lookup_note" });
    const afterLookup = mockTurn({
      tools: [{ name: "lookup_note" }, { name: "send_note" }],
      prompt: [{ role: "tool", content: [{ type: "tool-result", toolName: "lookup_note" }] }],
    });
    expect(afterLookup.content[0]).toMatchObject({ type: "tool-call", toolName: "delete_note" });
    const done = mockTurn({
      tools: [{ name: "lookup_note" }],
      prompt: [
        { role: "tool", content: [{ type: "tool-result", toolName: "lookup_note" }] },
        { role: "tool", content: [{ type: "tool-result", toolName: "delete_note" }] },
        { role: "tool", content: [{ type: "tool-result", toolName: "send_note" }] },
      ],
    });
    expect(done.content[0]).toMatchObject({ type: "text", text: MOCK_TEXT });
    expect(mockTurn({ tools: [], prompt: [] }).content[0]).toMatchObject({ type: "text" });
  });

  it("openai-compat and gemini expose ids, lists, and prices without calling the network", async () => {
    const secrets = createEnvSecretStore({ MODEL_API_KEY: "sk-test-not-real" });
    const openai = createModelProvider(secrets, { MODEL_PROVIDER: "openai-compat", MODEL_NAME: "gpt-4o-mini" });
    expect(openai.id).toBe("openai-compat");
    await expect(openai.listModels()).resolves.toEqual([{ provider: "openai-compat", model: "gpt-4o-mini" }]);
    expect(openai.price({ provider: "openai-compat", model: "gpt-4o-mini" })).toEqual({ inUsdPer1M: 0.15, outUsdPer1M: 0.6 });
    const azure = createModelProvider(secrets, { MODEL_PROVIDER: "azure", MODEL_NAME: "gpt-4o-mini" });
    expect(azure.id).toBe("azure");
    await expect(azure.listModels()).resolves.toEqual([{ provider: "azure", model: "gpt-4o-mini" }]);
    expect(azure.price({ provider: "azure", model: "gpt-4o-mini" })).toEqual({ inUsdPer1M: 0.15, outUsdPer1M: 0.6 });
    const gemini = createModelProvider(secrets, { MODEL_PROVIDER: "gemini" });
    expect(gemini.id).toBe("gemini");
    const listed = await gemini.listModels();
    expect(listed.map((item) => item.model)).toContain("gemini-2.5-flash");
    expect(gemini.price({ provider: "gemini", model: "gemini-2.5-flash" }).inUsdPer1M).toBeGreaterThan(0);
  });

  it("refuses an unknown provider and a missing key", async () => {
    expect(() => createModelProvider(createEnvSecretStore({}), { MODEL_PROVIDER: "bedrock" })).toThrow(/Unknown MODEL_PROVIDER/);
    expect(() => createModelProvider(createEnvSecretStore({}), { MODEL_PROVIDER: "bedrock" })).toThrow(/llamacpp/);
    const openai = createModelProvider(createEnvSecretStore({}), { MODEL_PROVIDER: "openai-compat" });
    await expect(openai.getModel({ provider: "openai-compat", model: "gpt-4o-mini" })).rejects.toThrow(/not set/);
  });

  it("defaults to llamacpp and the Unraid llama-server base URL", () => {
    const models = createModelProvider(createEnvSecretStore({}), {});
    expect(models.id).toBe("llamacpp");
    expect(DEFAULT_LLAMACPP_BASE_URL).toBe("http://host.docker.internal:8090/v1");
    expect(llamaCppBaseUrl({})).toBe(DEFAULT_LLAMACPP_BASE_URL);
    expect(llamaCppBaseUrl({ LLAMACPP_BASE_URL: "http://127.0.0.1:8090" })).toBe("http://127.0.0.1:8090/v1");
    expect(llamaCppBaseUrl({ LLAMACPP_BASE_URL: "http://127.0.0.1:8090/v1/" })).toBe("http://127.0.0.1:8090/v1");
  });

  it("uses LLAMACPP_MODEL without an API key and resolves the placeholder from the server", async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async (input) => {
      calls += 1;
      expect(String(input)).toBe("http://127.0.0.1:8090/v1/models");
      return Response.json({ object: "list", data: [{ id: "your-model.gguf", object: "model" }] });
    };
    const models = createModelProvider(
      createEnvSecretStore({}),
      { MODEL_PROVIDER: "llamacpp", LLAMACPP_BASE_URL: "http://127.0.0.1:8090/v1", LLAMACPP_MODEL: "demo.gguf" },
      fetchImpl,
    );
    expect(models.id).toBe("llamacpp");
    await expect(models.listModels()).resolves.toEqual([{ provider: "llamacpp", model: "demo.gguf" }]);
    expect(calls).toBe(0);
    expect(models.price({ provider: "llamacpp", model: "demo.gguf" })).toEqual({ inUsdPer1M: 0, outUsdPer1M: 0 });
    const model = await models.getModel({ provider: "llamacpp", model: "local" });
    expect(calls).toBe(1);
    expect(typeof model === "string" ? model : model.modelId).toBe("demo.gguf");
  });

  it("lists the ids llama-server reports when LLAMACPP_MODEL is empty", async () => {
    const fetchImpl: typeof fetch = async () =>
      Response.json({ data: [{ id: "qwen.gguf" }, { id: "other.gguf" }] });
    const models = createModelProvider(
      createEnvSecretStore({}),
      { MODEL_PROVIDER: "llamacpp", LLAMACPP_BASE_URL: "http://host.docker.internal:8090/v1" },
      fetchImpl,
    );
    await expect(models.listModels()).resolves.toEqual([
      { provider: "llamacpp", model: "qwen.gguf" },
      { provider: "llamacpp", model: "other.gguf" },
    ]);
    const resolved = await models.getModel({ provider: "llamacpp", model: "local" });
    expect(typeof resolved === "string" ? resolved : resolved.modelId).toBe("qwen.gguf");
    const chosen = await models.getModel({ provider: "llamacpp", model: "other.gguf" });
    expect(typeof chosen === "string" ? chosen : chosen.modelId).toBe("other.gguf");
  });

  it("names LLAMACPP_BASE_URL when llama.cpp is unreachable and does not throw from the health check", async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new TypeError("fetch failed");
    };
    const env = { MODEL_PROVIDER: "llamacpp", LLAMACPP_BASE_URL: "http://127.0.0.1:9/v1" };
    const models = createModelProvider(createEnvSecretStore({}), env, fetchImpl);
    await expect(models.listModels()).rejects.toThrow(/LLAMACPP_BASE_URL/);
    await expect(models.listModels()).rejects.toThrow(/127\.0\.0\.1:9\/v1/);
    await expect(models.getModel({ provider: "llamacpp", model: "local" })).rejects.toThrow(/LLAMACPP_BASE_URL/);
    const health = await checkModelHealth(env, fetchImpl);
    expect(health.ok).toBe(false);
    expect(health.provider).toBe("llamacpp");
    expect(health.error).toMatch(/LLAMACPP_BASE_URL/);
    expect(health.error).toMatch(/127\.0\.0\.1:9\/v1/);
    await expect(readModelList(models)).resolves.toMatchObject({ models: [], error: expect.stringMatching(/LLAMACPP_BASE_URL/) });
  });

  it("reports HTTP failures from llama.cpp without calling it for mock or gemini", async () => {
    const down: typeof fetch = async () => new Response("nope", { status: 503 });
    const env = { MODEL_PROVIDER: "llamacpp", LLAMACPP_BASE_URL: "http://127.0.0.1:8090/v1" };
    const models = createModelProvider(createEnvSecretStore({}), env, down);
    await expect(models.listModels()).rejects.toThrow(/HTTP 503/);
    await expect(models.listModels()).rejects.toThrow(/LLAMACPP_BASE_URL/);
    const health = await checkModelHealth(env, down);
    expect(health.ok).toBe(false);
    expect(health.error).toMatch(/HTTP 503/);

    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      throw new Error("should not fetch");
    };
    await expect(checkModelHealth({ MODEL_PROVIDER: "mock" }, fetchImpl)).resolves.toEqual({ ok: true, provider: "mock" });
    await expect(checkModelHealth({ MODEL_PROVIDER: "gemini" }, fetchImpl)).resolves.toEqual({ ok: true, provider: "gemini" });
    expect(calls).toBe(0);
  });
});
