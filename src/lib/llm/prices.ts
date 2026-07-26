/**
 * Price table for spend estimation .
 * Prices are USD per 1,000,000 tokens. Lookup matches by model-id
 * substring (case-insensitive); falls back to a conservative default.
 * These are planning estimates for the budget guard, not billing.
 */

export interface ModelPrice {
  inputPerM: number;
  outputPerM: number;
}

const TABLE: Array<{ match: RegExp; price: ModelPrice }> = [
  { match: /opus/i, price: { inputPerM: 15, outputPerM: 75 } },
  { match: /sonnet/i, price: { inputPerM: 3, outputPerM: 15 } },
  { match: /haiku/i, price: { inputPerM: 1, outputPerM: 5 } },
  // router-prefixed variants like "anthropic/claude-..." fall through to the above.
];

const DEFAULT_PRICE: ModelPrice = { inputPerM: 3, outputPerM: 15 };

export function priceForModel(modelId: string): ModelPrice {
  for (const { match, price } of TABLE) {
    if (match.test(modelId)) return price;
  }
  return DEFAULT_PRICE;
}

export function estimateUsd(modelId: string, inTokens: number, outTokens: number): number {
  const p = priceForModel(modelId);
  return (inTokens * p.inputPerM) / 1e6 + (outTokens * p.outputPerM) / 1e6;
}
