export interface TokenPrice {
  inUsdPer1M: number;
  outUsdPer1M: number;
}

/** USD for a completed call. Rounded to 1e-8 so float dust does not flap the cap. */
export function costUsd(tokensIn: number, tokensOut: number, price: TokenPrice): number {
  const raw = (tokensIn * price.inUsdPer1M + tokensOut * price.outUsdPer1M) / 1_000_000;
  return Math.round(raw * 1e8) / 1e8;
}

/**
 * Rough cost of the next call, used BEFORE the provider is contacted.
 * Input tokens are estimated as chars/4. Output is reserved up to maxOutputTokens.
 */
export function estimateCallUsd(promptChars: number, maxOutputTokens: number, price: TokenPrice): number {
  const inTokens = Math.max(1, Math.ceil(Math.max(0, promptChars) / 4));
  const outTokens = Math.max(1, maxOutputTokens);
  return costUsd(inTokens, outTokens, price);
}

export type BudgetDecision = "ok" | "budget_exceeded";

/** Hard stop: if this call could push the run over its cap, do not make it. */
export function budgetDecision(spentUsd: number, capUsd: number, nextUsd: number): BudgetDecision {
  if (!(capUsd > 0) || !(nextUsd >= 0) || !(spentUsd >= 0)) return "budget_exceeded";
  if (spentUsd + nextUsd > capUsd + 1e-9) return "budget_exceeded";
  return "ok";
}

/** Positive total of step costs. Dust and negative amounts do not reduce it. */
export function sumStepCosts(steps: ReadonlyArray<object>): number {
  const total = steps.reduce((sum, step) => {
    if (!("costUsd" in step)) return sum;
    const cost = step.costUsd;
    if (typeof cost !== "number" || !Number.isFinite(cost) || cost <= 0) return sum;
    return sum + cost;
  }, 0);
  return Math.round(total * 1e8) / 1e8;
}

export function dailyCapReached(spentTodayUsd: number, dailyCapUsd: number): boolean {
  return !(dailyCapUsd > 0) || spentTodayUsd >= dailyCapUsd - 1e-9;
}

export function dailyCapMessage(spentTodayUsd: number, dailyCapUsd: number): string {
  return `Daily cap of ${formatUsd(dailyCapUsd)} is reached (${formatUsd(spentTodayUsd)} spent today). This run was not started.`;
}

export function agentDailyCapMessage(spentTodayUsd: number, dailyCapUsd: number): string {
  return `Agent daily cap of ${formatUsd(dailyCapUsd)} is reached (${formatUsd(spentTodayUsd)} spent on this agent today). This run was not started.`;
}

export function formatUsd(n: number): string {
  if (!Number.isFinite(n) || Math.abs(n) < 5e-5) return "$0.00";
  const abs = Math.abs(n);
  const body = abs < 0.01 ? abs.toFixed(4) : abs.toFixed(2);
  return n < 0 ? `-$${body}` : `$${body}`;
}

export function formatWhen(value: Date | string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return (
    new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
    }).format(date) + " UTC"
  );
}

export function formatDuration(start: Date | string, end?: Date | string | null): string {
  if (!end) return "—";
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}
