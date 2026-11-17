/**
 * List prices in USD per million tokens (claude-api skill model table, cached 2026-10-06; Claude Opus 5.5: $4 input, $20 output,
 * 5-minute cache writes $5, cache reads $0.20). The fallback models a refused request may be re-run on are priced too, because
 * a fallback attempt bills at the fallback model's own rates.
 *
 * An unknown model is priced as the dearest entry: over-counting spend against a hard cap is recoverable, under-counting is not.
 */
export interface Price {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}

export const PRICES: Readonly<Record<string, Price>> = Object.freeze({
  'claude-opus-5-5': { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  'claude-opus-5': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-opus-4-8': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  // The test engine: priced like the default model, so the caps are exercised without spending anything.
  'fake-engine': { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
});

export const DEAREST: Price = Object.values(PRICES).reduce((a, b) => (b.output > a.output || (b.output === a.output && b.input > a.input) ? b : a));

export function priceFor(model: string): Price {
  if (PRICES[model]) return PRICES[model];
  // A served model id may carry a suffix; the longest known prefix wins.
  const k = Object.keys(PRICES)
    .filter((p) => model.startsWith(p))
    .sort((a, b) => b.length - a.length)[0];
  return k ? PRICES[k] : DEAREST;
}

export function costUsd(model: string, t: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }): number {
  const p = priceFor(model);
  const usd = (t.inputTokens * p.input + t.outputTokens * p.output + t.cacheReadTokens * p.cacheRead + t.cacheWriteTokens * p.cacheWrite) / 1e6;
  return Math.round(usd * 1e6) / 1e6;
}

/**
 * A pessimistic token count for text that has not been sent yet: about 3.5 characters per token for ASCII and one token per
 * character for everything else (Georgian script tokenises far more densely than English).
 */
export function estimateTokens(text: string): number {
  let ascii = 0;
  let other = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) < 128) ascii++;
    else other++;
  }
  return Math.ceil(ascii / 3.5) + other;
}

/** Worst case of one call: every input token at the dearest input rate of the dearest model (a cache write), plus max_tokens of output. */
export function worstCaseUsd(inputTokens: number, maxTokens: number): number {
  return (inputTokens * Math.max(DEAREST.input, DEAREST.cacheWrite) + maxTokens * DEAREST.output) / 1e6;
}
