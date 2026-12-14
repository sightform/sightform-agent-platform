import { readFileSync } from "node:fs";
import bundled from "./prices.json";
import type { TokenPrice } from "@/domain/cost";

export interface PriceTable {
  fallback: TokenPrice;
  mock: TokenPrice;
  llamacpp: TokenPrice;
  models: Record<string, TokenPrice>;
}

const DEFAULT_TABLE = bundled as PriceTable;

/** Bundled prices, or the JSON file at PRICE_TABLE_PATH. llamacpp and local are always the zero row. */
export function loadPriceTable(env: Record<string, string | undefined> = process.env): PriceTable {
  const path = env.PRICE_TABLE_PATH?.trim();
  if (!path) return DEFAULT_TABLE;
  const parsed = JSON.parse(readFileSync(path, "utf8")) as PriceTable;
  return {
    fallback: parsed.fallback ?? DEFAULT_TABLE.fallback,
    mock: parsed.mock ?? DEFAULT_TABLE.mock,
    llamacpp: parsed.llamacpp ?? DEFAULT_TABLE.llamacpp,
    models: parsed.models ?? {},
  };
}

export function priceFor(provider: string, model: string, table = loadPriceTable()): TokenPrice {
  if (provider === "llamacpp" || provider === "local") return table.llamacpp;
  if (provider === "mock") return table.mock;
  return table.models[model] ?? table.fallback;
}
