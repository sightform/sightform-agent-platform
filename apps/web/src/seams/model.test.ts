import { describe, expect, it } from "vitest";
import { createEnvSecretStore } from "./secrets";
import { createModelProvider, MOCK_TEXT } from "./model";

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
    const openai = createModelProvider(createEnvSecretStore({}), { MODEL_PROVIDER: "openai-compat" });
    await expect(openai.getModel({ provider: "openai-compat", model: "gpt-4o-mini" })).rejects.toThrow(/not set/);
  });
});
