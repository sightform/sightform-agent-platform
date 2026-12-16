import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { MockLanguageModelV3 } from "ai/test";
import type { LanguageModel } from "ai";
import type { ModelRef } from "@/domain/types";
import type { TokenPrice } from "@/domain/cost";
import { priceFor } from "@/config/prices";
import { DEMO_TOOL_ORDER } from "@/gateway/policy";
import { DEMO_ARGS } from "@/mcp/mock-server";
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

const MODEL_SECRET = { key: "model/api-key" };

/**
 * Paul's Unraid image (TheHoff10/llama-cpp-unraid) exposes llama-server on 8090.
 * The image does not change the API path: OpenAI routes stay under /v1.
 * Stock llama-server listens on 8080; this default follows that image.
 */
export const DEFAULT_LLAMACPP_BASE_URL = "http://host.docker.internal:8090/v1";

/** Stored on seeded agents until /v1/models reports the loaded GGUF. llama-server serves that model. */
export const LLAMACPP_PLACEHOLDER_MODEL = "local";

/** llama-server does not check a key. The OpenAI-compatible client still wants a string. */
const LLAMACPP_DUMMY_API_KEY = "llamacpp";

const LLAMACPP_PROBE_MS = 4000;

export function createModelProvider(
  secrets: SecretStore,
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
): ModelProvider {
  const id = blank(env.MODEL_PROVIDER) ?? "llamacpp";
  const primary = providerFor(id, secrets, env, fetchImpl);
  if (primary.id === "mock") return primary;
  const mock = createMockProvider(env);
  return {
    id: primary.id,
    listModels: () => primary.listModels(),
    async getModel(ref) {
      if (ref.provider === "mock") return mock.getModel(ref);
      return primary.getModel(ref);
    },
    price(ref) {
      if (ref.provider === "mock") return mock.price(ref);
      return primary.price(ref);
    },
  };
}

function providerFor(
  id: string,
  secrets: SecretStore,
  env: Record<string, string | undefined>,
  fetchImpl: typeof fetch,
): ModelProvider {
  if (id === "llamacpp") return createLlamaCppProvider(env, fetchImpl);
  if (id === "mock") return createMockProvider(env);
  if (id === "gemini") return createGeminiProvider(secrets);
  if (id === "openai-compat") return createOpenAIProvider(secrets, env);
  if (id === "azure") return createAzureProvider(secrets, env);
  throw new Error(`Unknown MODEL_PROVIDER "${id}". Use llamacpp, mock, openai-compat, azure, or gemini.`);
}

function blank(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/** OpenAI-compatible base, always ending in /v1. */
export function llamaCppBaseUrl(env: Record<string, string | undefined>): string {
  const raw = (blank(env.LLAMACPP_BASE_URL) ?? DEFAULT_LLAMACPP_BASE_URL).replace(/\/+$/, "");
  return raw.endsWith("/v1") ? raw : `${raw}/v1`;
}

export interface ModelHealth {
  ok: boolean;
  provider: string;
  model?: string;
  baseUrl?: string;
  error?: string;
}

/**
 * Probe the configured provider. mock, gemini, openai-compat, and azure do not call llama.cpp.
 * A down llama-server returns ok: false and names LLAMACPP_BASE_URL. It does not throw.
 */
export async function checkModelHealth(
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<ModelHealth> {
  const id = blank(env.MODEL_PROVIDER) ?? "llamacpp";
  if (id !== "llamacpp") return { ok: true, provider: id };
  const baseUrl = llamaCppBaseUrl(env);
  try {
    const ids = await fetchLlamaCppModelIds(baseUrl, fetchImpl);
    const configured = blank(env.LLAMACPP_MODEL);
    return { ok: true, provider: id, baseUrl, model: configured ?? ids[0] };
  } catch (error) {
    return {
      ok: false,
      provider: id,
      baseUrl,
      error: error instanceof Error ? error.message : llamaCppUnreachableMessage(baseUrl),
    };
  }
}

/** Page reads. A down server becomes a message instead of an unhandled exception. */
export async function readModelList(models: ModelProvider): Promise<{ models: ModelRef[]; error: string | null }> {
  try {
    return { models: await models.listModels(), error: null };
  } catch (error) {
    return { models: [], error: error instanceof Error ? error.message : "Model list failed" };
  }
}

/** Builder list always includes mock, even after the agent has been switched to another model. */
export function builderModels(listed: ModelRef[], current?: ModelRef, mockModel = "mock-small"): ModelRef[] {
  const models = listed.some((model) => model.provider === "mock") ? [...listed] : [...listed, { provider: "mock", model: mockModel }];
  if (current && !models.some((model) => model.provider === current.provider && model.model === current.model)) {
    return [current, ...models];
  }
  return models;
}

/** Empty allowed list means every model the provider offers. */
export function visibleModels(models: ModelRef[], allowed: string[] | undefined): ModelRef[] {
  const names = (allowed ?? []).map((item) => item.trim()).filter(Boolean);
  if (names.length === 0) return models;
  return models.filter((model) => names.includes(`${model.provider}/${model.model}`));
}

/**
 * One mock turn. With tools offered, emit lookup_note, then delete_note, then send_note,
 * skipping any tool that already has a tool result in the prompt. Otherwise return text.
 * Callers pass this through generateText, the same path as llamacpp.
 */
export function mockTurn(
  options: { prompt?: unknown; tools?: ReadonlyArray<{ name?: string }> },
  overrides?: { text?: string; tokensIn?: number; tokensOut?: number },
) {
  const tokensIn = overrides?.tokensIn ?? MOCK_TOKENS_IN;
  const tokensOut = overrides?.tokensOut ?? MOCK_TOKENS_OUT;
  const usage = {
    inputTokens: { total: tokensIn, noCache: tokensIn, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: tokensOut, text: tokensOut, reasoning: 0 },
  };
  const long = JSON.stringify(options.prompt ?? "").includes("e2e-long-output");
  const offered = !long && (options.tools?.some((item) => item.name) ?? false);
  const answered = toolResultsIn(options.prompt);
  const offeredNames = new Set((options.tools ?? []).map((item) => item.name).filter((name): name is string => Boolean(name)));
  const demoOffered = DEMO_TOOL_ORDER.some((name) => offeredNames.has(name));
  const next = offered && demoOffered ? DEMO_TOOL_ORDER.find((name) => !answered.has(name)) : offered && !demoOffered ? undefined : offered ? DEMO_TOOL_ORDER.find((name) => !answered.has(name)) : undefined;
  if (next) {
    return {
      content: [
        {
          type: "tool-call" as const,
          toolCallId: `call_${next}`,
          toolName: next,
          input: JSON.stringify(DEMO_ARGS[next] ?? {}),
        },
      ],
      finishReason: { unified: "tool-calls" as const, raw: undefined },
      usage,
      warnings: [],
    };
  }
  const named = (suffix: string) => [...offeredNames].find((name) => name === suffix || name.endsWith(`__${suffix}`));
  const drafts = named("list_drafts");
  const webSearch = named("web_search");
  const webFetch = named("web_fetch");
  if (offered && drafts && webFetch && !answered.has(drafts)) {
    return toolCall(drafts, "call_list_drafts", {}, usage);
  }
  if (offered && webSearch && !answered.has(webSearch)) {
    return toolCall(webSearch, "call_web_search", { query: "staff engineer", max_results: 5 }, usage);
  }
  if (offered && webFetch && !answered.has(webFetch)) {
    return toolCall(webFetch, "call_web_fetch", { url: process.env.WEB_FETCH_FIXTURE_URL || "https://example.com/jobs" }, usage);
  }
  const draft = named("create_draft");
  if (offered && draft && !answered.has(draft)) {
    return {
      content: [
        {
          type: "tool-call" as const,
          toolCallId: "call_create_draft",
          toolName: draft,
          input: JSON.stringify({ to: "ada@example.com", subject: "Intro", body: "Hello from Sightform" }),
        },
      ],
      finishReason: { unified: "tool-calls" as const, raw: undefined },
      usage,
      warnings: [],
    };
  }
  return {
    content: [
      {
        type: "text" as const,
        text: long ? Array.from({ length: 50 }, (_, index) => `wiki line ${index + 1}`).join("\n") : (overrides?.text ?? MOCK_TEXT),
      },
    ],
    finishReason: { unified: "stop" as const, raw: undefined },
    usage,
    warnings: [],
  };
}

function toolCall(
  toolName: string,
  toolCallId: string,
  input: unknown,
  usage: { inputTokens: { total: number; noCache: number; cacheRead: number; cacheWrite: number }; outputTokens: { total: number; text: number; reasoning: number } },
) {
  return {
    content: [{ type: "tool-call" as const, toolCallId, toolName, input: JSON.stringify(input) }],
    finishReason: { unified: "tool-calls" as const, raw: undefined },
    usage,
    warnings: [],
  };
}

function toolResultsIn(prompt: unknown): Set<string> {
  const names = new Set<string>();
  if (!Array.isArray(prompt)) return names;
  for (const message of prompt) {
    if (!message || typeof message !== "object" || !("content" in message)) continue;
    const content = (message as { content?: unknown }).content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (!part || typeof part !== "object") continue;
      const record = part as { type?: unknown; toolName?: unknown };
      if (record.type === "tool-result" && typeof record.toolName === "string") names.add(record.toolName);
    }
  }
  return names;
}

function createMockProvider(env: Record<string, string | undefined>): ModelProvider {
  const modelName = env.MODEL_NAME || "mock-small";
  const ref = { provider: "mock", model: modelName };
  const model = new MockLanguageModelV3({
    provider: "mock",
    modelId: modelName,
    doGenerate: async (options) => {
      const delay = Number(env.MOCK_MODEL_DELAY_MS ?? "0");
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      return mockTurn(options);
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
    price(ref) {
      return priceFor("mock", ref.model);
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
      return priceFor("openai-compat", ref.model);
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
      return priceFor("openai-compat", ref.model);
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
      return priceFor("gemini", ref.model);
    },
    async getModel(ref) {
      const apiKey = await secrets.get(MODEL_SECRET);
      const google = createGoogleGenerativeAI({ apiKey });
      return google.languageModel(ref.model);
    },
  };
}

function createLlamaCppProvider(env: Record<string, string | undefined>, fetchImpl: typeof fetch): ModelProvider {
  const baseUrl = llamaCppBaseUrl(env);
  const configured = blank(env.LLAMACPP_MODEL);
  return {
    id: "llamacpp",
    async listModels() {
      if (configured) return [{ provider: "llamacpp", model: configured }];
      const ids = await fetchLlamaCppModelIds(baseUrl, fetchImpl);
      return ids.map((model) => ({ provider: "llamacpp", model }));
    },
    price(ref) {
      return priceFor("llamacpp", ref.model);
    },
    async getModel(ref) {
      const ids = await fetchLlamaCppModelIds(baseUrl, fetchImpl);
      const modelId = pickLlamaModel(ref.model, configured, ids);
      const client = createOpenAICompatible({
        name: "llamacpp",
        baseURL: baseUrl,
        apiKey: LLAMACPP_DUMMY_API_KEY,
        fetch: llamaCppFetch(baseUrl, fetchImpl),
      });
      return client.languageModel(modelId);
    },
  };
}

function pickLlamaModel(requested: string, configured: string | undefined, reported: string[]): string {
  if (requested && requested !== LLAMACPP_PLACEHOLDER_MODEL) return requested;
  if (configured) return configured;
  return reported[0] ?? LLAMACPP_PLACEHOLDER_MODEL;
}

function llamaCppUnreachableMessage(baseUrl: string, cause?: unknown): string {
  const detail = cause instanceof Error && cause.message ? ` ${cause.message}` : "";
  return `llama.cpp server is unreachable at ${baseUrl} (LLAMACPP_BASE_URL). Start llama-server, or set LLAMACPP_BASE_URL to its OpenAI-compatible base, including /v1.${detail}`;
}

async function fetchLlamaCppModelIds(baseUrl: string, fetchImpl: typeof fetch): Promise<string[]> {
  const url = `${baseUrl}/models`;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${LLAMACPP_DUMMY_API_KEY}` },
      signal: AbortSignal.timeout(LLAMACPP_PROBE_MS),
    });
  } catch (cause) {
    throw new Error(llamaCppUnreachableMessage(baseUrl, cause));
  }
  if (!response.ok) {
    throw new Error(`llama.cpp server at ${baseUrl} (LLAMACPP_BASE_URL) returned HTTP ${response.status} for /models.`);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error(`llama.cpp server at ${baseUrl} (LLAMACPP_BASE_URL) returned a non-JSON body from /models.`);
  }
  const data = body && typeof body === "object" && "data" in body ? (body as { data?: unknown }).data : undefined;
  const ids = Array.isArray(data)
    ? data.flatMap((item) => {
        if (!item || typeof item !== "object" || !("id" in item)) return [];
        const id = (item as { id?: unknown }).id;
        return typeof id === "string" && id.trim() ? [id.trim()] : [];
      })
    : [];
  if (ids.length === 0) {
    throw new Error(
      `llama.cpp server at ${baseUrl} (LLAMACPP_BASE_URL) reported no models at /models. Load a GGUF, or set LLAMACPP_MODEL.`,
    );
  }
  return ids;
}

function llamaCppFetch(baseUrl: string, fetchImpl: typeof fetch): typeof fetch {
  return async (input, init) => {
    try {
      return await fetchImpl(input, init);
    } catch (cause) {
      throw new Error(llamaCppUnreachableMessage(baseUrl, cause));
    }
  };
}
