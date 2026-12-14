import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { MockLanguageModelV3 } from "ai/test";
import type { LanguageModel } from "ai";
import type { ModelRef } from "@/domain/types";
import type { TokenPrice } from "@/domain/cost";
import type { SecretStore } from "@/seams/secrets";

/**
 * Seam 1. The runtime asks this interface for a model. Vendor SDKs stay in this file.
 * getModel is async so the API key is read from SecretStore at call time.
 */
export interface ModelProvider {
  id: string;
  getModel: (ref: ModelRef) => Promise<LanguageModel>;
  listModels: () => Promise<ModelRef[]>;
  price: (ref: ModelRef) => TokenPrice;
}

export const MOCK_TEXT = "Draft ready. I summarized the task and stopped before any external action.";
export const MOCK_TOKENS_IN = 120;
export const MOCK_TOKENS_OUT = 48;

/**
 * Hand-set. The spec treats the price table as config, reviewed when a provider changes rates.
 * These are planning numbers, not a live price feed.
 */
const OPENAI_PRICES: Record<string, TokenPrice> = {
  "gpt-4o-mini": { inUsdPer1M: 0.15, outUsdPer1M: 0.6 },
  "gpt-4.1-mini": { inUsdPer1M: 0.4, outUsdPer1M: 1.6 },
  "gpt-4o": { inUsdPer1M: 2.5, outUsdPer1M: 10 },
};

const GEMINI_PRICES: Record<string, TokenPrice> = {
  "gemini-2.5-flash": { inUsdPer1M: 0.3, outUsdPer1M: 2.5 },
  "gemini-2.5-pro": { inUsdPer1M: 1.25, outUsdPer1M: 10 },
};

const FALLBACK_PRICE: TokenPrice = { inUsdPer1M: 1, outUsdPer1M: 3 };

/** Synthetic, so a mock run shows a non-zero cost without a real invoice. */
const MOCK_PRICE: TokenPrice = { inUsdPer1M: 5, outUsdPer1M: 15 };

const MODEL_SECRET = { key: "model/api-key" };

export function createModelProvider(secrets: SecretStore, env: Record<string, string | undefined> = process.env): ModelProvider {
  const id = env.MODEL_PROVIDER ?? "mock";
  if (id === "mock") return createMockProvider(env);
  if (id === "gemini") return createGeminiProvider(secrets);
  if (id === "openai-compat") return createOpenAIProvider(secrets, env);
  if (id === "azure") return createAzureProvider(secrets, env);
  throw new Error(`Unknown MODEL_PROVIDER "${id}". Use mock, openai-compat, azure, or gemini.`);
}

function createMockProvider(env: Record<string, string | undefined>): ModelProvider {
  const modelName = env.MODEL_NAME || "mock-small";
  const ref = { provider: "mock", model: modelName };
  const model = new MockLanguageModelV3({
    provider: "mock",
    modelId: modelName,
    doGenerate: async () => {
      const delay = Number(env.MOCK_MODEL_DELAY_MS ?? "0");
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      return {
        content: [{ type: "text", text: MOCK_TEXT }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: { total: MOCK_TOKENS_IN, noCache: MOCK_TOKENS_IN, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: MOCK_TOKENS_OUT, text: MOCK_TOKENS_OUT, reasoning: 0 },
        },
        warnings: [],
      };
    },
  });
  return {
    id: "mock",
    async getModel(requested) {
      if (requested.provider !== "mock") throw new Error(`Mock provider cannot serve ${requested.provider}`);
      return model as unknown as LanguageModel;
    },
    async listModels() {
      return [ref];
    },
    price() {
      return MOCK_PRICE;
    },
  };
}

function createOpenAIProvider(secrets: SecretStore, env: Record<string, string | undefined>): ModelProvider {
  const modelName = env.MODEL_NAME || "gpt-4o-mini";
  return {
    id: "openai-compat",
    async listModels() {
      return [{ provider: "openai-compat", model: modelName }];
    },
    price(ref) {
      return OPENAI_PRICES[ref.model] ?? FALLBACK_PRICE;
    },
    async getModel(ref) {
      const apiKey = await secrets.get(MODEL_SECRET);
      const client = createOpenAICompatible({
        name: "openai-compat",
        baseURL: env.MODEL_BASE_URL || "https://api.openai.com/v1",
        apiKey,
      });
      return client.languageModel(ref.model);
    },
  };
}

function createAzureProvider(secrets: SecretStore, env: Record<string, string | undefined>): ModelProvider {
  const modelName = env.MODEL_NAME || "gpt-4o-mini";
  return {
    id: "azure",
    async listModels() {
      return [{ provider: "azure", model: modelName }];
    },
    price(ref) {
      return OPENAI_PRICES[ref.model] ?? FALLBACK_PRICE;
    },
    async getModel(ref) {
      const apiKey = await secrets.get(MODEL_SECRET);
      const client = createOpenAICompatible({
        name: "azure",
        baseURL: env.AZURE_OPENAI_BASE_URL || env.MODEL_BASE_URL || "https://example.openai.azure.com/openai/v1",
        apiKey,
      });
      return client.languageModel(ref.model);
    },
  };
}

function createGeminiProvider(secrets: SecretStore): ModelProvider {
  const models = [
    { provider: "gemini", model: "gemini-2.5-flash" },
    { provider: "gemini", model: "gemini-2.5-pro" },
  ];
  return {
    id: "gemini",
    async listModels() {
      return models;
    },
    price(ref) {
      return GEMINI_PRICES[ref.model] ?? FALLBACK_PRICE;
    },
    async getModel(ref) {
      const apiKey = await secrets.get(MODEL_SECRET);
      const google = createGoogleGenerativeAI({ apiKey });
      return google.languageModel(ref.model);
    },
  };
}
