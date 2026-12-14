import { describe, expect, it } from "vitest";
import { budgetDecision, costUsd, dailyCapMessage, dailyCapReached, estimateCallUsd, formatUsd, sumStepCosts } from "./cost";

describe("cost cap", () => {
  const price = { inUsdPer1M: 2, outUsdPer1M: 8 };

  it("prices tokens from the provider table", () => {
    expect(costUsd(1_000_000, 0, price)).toBe(2);
    expect(costUsd(0, 500_000, price)).toBe(4);
    expect(costUsd(100, 50, price)).toBe(0.0006);
  });

  it("refuses a call that would cross the run cap", () => {
    expect(budgetDecision(0.9, 1, 0.2)).toBe("budget_exceeded");
    expect(budgetDecision(1, 1, 0.01)).toBe("budget_exceeded");
    expect(budgetDecision(0, 0, 0.01)).toBe("budget_exceeded");
  });

  it("allows a call that fits", () => {
    expect(budgetDecision(0.2, 1, 0.2)).toBe("ok");
    expect(budgetDecision(0, 1, estimateCallUsd(400, 256, price))).toBe("ok");
  });

  it("estimates at least one input and one output token", () => {
    expect(estimateCallUsd(0, 0, { inUsdPer1M: 1_000_000, outUsdPer1M: 1_000_000 })).toBe(2);
  });

  it("sums step costs as a positive total that matches the timeline format", () => {
    const step = costUsd(120, 48, { inUsdPer1M: 5, outUsdPer1M: 15 });
    const total = sumStepCosts([{ costUsd: step }, { costUsd: -0.00004 }, {}]);
    expect(total).toBe(step);
    expect(total).toBeGreaterThan(0);
    expect(formatUsd(total)).toBe("$0.0013");
    expect(formatUsd(total)).toBe(formatUsd(step));
    expect(formatUsd(total)).not.toContain("-");
    expect(formatUsd(-0.00004)).toBe("$0.00");
  });

  it("blocks a new run once today's spend reaches the daily cap", () => {
    expect(dailyCapReached(25, 25)).toBe(true);
    expect(dailyCapReached(25.01, 25)).toBe(true);
    expect(dailyCapReached(24.99, 25)).toBe(false);
    expect(dailyCapMessage(25, 25)).toBe(
      "Daily cap of $25.00 is reached ($25.00 spent today). This run was not started.",
    );
  });
});
