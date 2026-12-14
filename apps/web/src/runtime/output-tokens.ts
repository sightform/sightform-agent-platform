export const LLAMACPP_DEFAULT_OUTPUT_TOKENS = 2048;
export const PAID_DEFAULT_OUTPUT_TOKENS = 1024;

/**
 * Per-agent override, then MODEL_MAX_OUTPUT_TOKENS, then 2048 for llamacpp and 1024 for paid providers.
 * mock uses the paid default so a test estimate stays small unless the env or the agent sets one.
 */
export function resolveMaxOutputTokens(providerId: string, override?: number, env = process.env.MODEL_MAX_OUTPUT_TOKENS): number {
  if (typeof override === "number" && Number.isFinite(override) && override > 0) return Math.floor(override);
  if (env && env.trim()) {
    const parsed = Number(env);
    if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed);
  }
  return providerId === "llamacpp" ? LLAMACPP_DEFAULT_OUTPUT_TOKENS : PAID_DEFAULT_OUTPUT_TOKENS;
}

export function outputLimitMessage(limit: number): string {
  return `model hit output token limit (${limit}); raise MODEL_MAX_OUTPUT_TOKENS`;
}
