import { describe, expect, it } from "vitest";
import { outputOverflows, outputPreview, OUTPUT_FOLD_BYTES, OUTPUT_FOLD_LINES } from "./output-fold";

describe("folded run output", () => {
  it("keeps short text and folds long tool results", () => {
    expect(outputOverflows("one line")).toBe(false);
    const lines = Array.from({ length: OUTPUT_FOLD_LINES + 1 }, (_, index) => `row ${index}`).join("\n");
    expect(outputOverflows(lines)).toBe(true);
    expect(outputPreview(lines).split("\n")).toHaveLength(OUTPUT_FOLD_LINES);
    expect(outputOverflows("x".repeat(OUTPUT_FOLD_BYTES + 1))).toBe(true);
    expect(new TextEncoder().encode(outputPreview("x".repeat(OUTPUT_FOLD_BYTES + 50))).length).toBeLessThanOrEqual(OUTPUT_FOLD_BYTES);
  });
});
