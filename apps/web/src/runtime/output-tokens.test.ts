import { describe, expect, it } from "vitest";
import { LLAMACPP_DEFAULT_OUTPUT_TOKENS, PAID_DEFAULT_OUTPUT_TOKENS, resolveMaxOutputTokens } from "./output-tokens";

describe("resolveMaxOutputTokens", () => {
  it("uses 2048 for llamacpp and 1024 for paid providers", () => {
    expect(resolveMaxOutputTokens("llamacpp", undefined, "")).toBe(LLAMACPP_DEFAULT_OUTPUT_TOKENS);
    expect(resolveMaxOutputTokens("openai-compat", undefined, "")).toBe(PAID_DEFAULT_OUTPUT_TOKENS);
    expect(resolveMaxOutputTokens("gemini", undefined, "")).toBe(PAID_DEFAULT_OUTPUT_TOKENS);
    expect(resolveMaxOutputTokens("azure", undefined, "")).toBe(PAID_DEFAULT_OUTPUT_TOKENS);
  });

  it("prefers the env, then a per-agent override", () => {
    expect(resolveMaxOutputTokens("openai-compat", undefined, "1500")).toBe(1500);
    expect(resolveMaxOutputTokens("llamacpp", 3000, "1500")).toBe(3000);
    expect(resolveMaxOutputTokens("llamacpp", 0, "1500")).toBe(1500);
  });
});
