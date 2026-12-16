export const DEFAULT_TOOL_RESULT_MAX_CHARS = 24_000;

export function toolResultMaxChars(env = process.env.TOOL_RESULT_MAX_CHARS): number {
  const raw = env?.trim();
  if (!raw) return DEFAULT_TOOL_RESULT_MAX_CHARS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_TOOL_RESULT_MAX_CHARS;
  return Math.floor(parsed);
}

/** What the model sees. The stored step keeps the full text. */
export function capToolResult(text: string, max = toolResultMaxChars()): string {
  if (text.length <= max) return text;
  const suffixFor = (kept: number) => `\n\ntruncated, ${kept} of ${text.length} chars`;
  let kept = Math.max(0, max - suffixFor(0).length);
  let suffix = suffixFor(kept);
  while (kept > 0 && kept + suffix.length > max) {
    kept -= 1;
    suffix = suffixFor(kept);
  }
  return text.slice(0, kept) + suffix;
}
