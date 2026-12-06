import type { ModelPrice, PricingTable } from './types.js';

/**
 * Date the built-in price list was last checked against the providers' price pages:
 * - https://developers.openai.com/api/docs/pricing
 * - https://platform.claude.com/docs/en/about-claude/pricing
 * - https://aistudio.google.com/docs/pricing
 *
 * Prices are standard (non-batch, non-priority) API prices in USD per 1M tokens.
 * Prices change often: override or extend them with the `pricing` option.
 */
export const PRICING_LAST_UPDATED = '2026-12-06';

const LEGACY = 'legacy model: price not listed on the current price page';

function openai(input: number, cachedInput: number | undefined, output: number, note?: string): ModelPrice {
  return { provider: 'openai', input, cachedInput, output, ...(note ? { note } : {}) };
}

/** Anthropic: 5-minute cache write, 1-hour cache write and cache read prices. */
function anthropic(
  input: number,
  cacheWrite: number,
  cacheWrite1h: number,
  cachedInput: number,
  output: number,
  note?: string,
): ModelPrice {
  return { provider: 'anthropic', input, cacheWrite, cacheWrite1h, cachedInput, output, ...(note ? { note } : {}) };
}

function google(input: number, output: number, cachedInput: number | undefined, extra: Partial<ModelPrice> = {}): ModelPrice {
  return { provider: 'google', input, output, cachedInput, ...extra };
}

/** Gemini Flash models whose prices double on 2027-01-01. */
const GEMINI_FLASH_2027 = google(0.75, 3.75, 0.075, {
  schedule: [{ from: '2027-01-01', input: 1.5, output: 7.5, cachedInput: 0.15 }],
});

export const DEFAULT_PRICING: PricingTable = {
  // ---------------------------------------------------------------- OpenAI
  'gpt-6.2-astra': openai(8, 0.4, 40),
  'gpt-6.2-sol': openai(2, 0.1, 10),
  'gpt-6.1-sol': openai(2, 0.1, 10),
  'gpt-6.1-terra': openai(1, 0.05, 5),
  'gpt-6-astra': openai(10, 1, 50),
  'gpt-6-sol': openai(2, 0.2, 10),
  'gpt-6-luna': openai(0.1, 0.01, 0.5),
  'gpt-5.6-sol': openai(5, 0.5, 30),
  'gpt-5.6-terra': openai(2, 0.2, 12),
  'gpt-5.6-luna': openai(0.2, 0.02, 1.2),
  'gpt-5.5': openai(5, 0.5, 30),
  'gpt-5.5-pro': openai(30, undefined, 180),
  'gpt-5.4': openai(2.5, 0.25, 15),
  'gpt-5.4-pro': openai(30, undefined, 180),
  'gpt-5.4-mini': openai(0.75, 0.075, 4.5),
  'gpt-5.4-nano': openai(0.2, 0.02, 1.25),
  'gpt-5.3-codex': openai(1.75, 0.175, 14),
  'gpt-5.2': openai(1.75, 0.175, 14),
  'gpt-5.2-pro': openai(21, undefined, 168),
  'gpt-5.1': openai(1.25, 0.125, 10),
  'gpt-5': openai(1.25, 0.125, 10),
  'gpt-5-mini': openai(0.25, 0.025, 2),
  'gpt-5-nano': openai(0.05, 0.005, 0.4),
  'gpt-5-pro': openai(15, undefined, 120),
  'gpt-5-search-api': openai(1.25, 0.125, 10),
  'chat-latest': openai(5, 0.5, 30),
  'gpt-4.1': openai(2, 0.5, 8),
  'gpt-4.1-mini': openai(0.4, 0.1, 1.6),
  'gpt-4.1-nano': openai(0.1, 0.025, 0.4, LEGACY),
  'gpt-4o': openai(2.5, 1.25, 10),
  'gpt-4o-mini': openai(0.15, 0.075, 0.6),
  o3: openai(2, 0.5, 8),
  'o3-pro': openai(20, undefined, 80),
  'o3-mini': openai(1.1, 0.55, 4.4, LEGACY),
  'o4-mini': openai(1.1, 0.275, 4.4, LEGACY),
  o1: openai(15, 7.5, 60, LEGACY),
  'text-embedding-3-small': openai(0.02, undefined, 0),
  'text-embedding-3-large': openai(0.13, undefined, 0),
  'text-embedding-ada-002': openai(0.1, undefined, 0),

  // ------------------------------------------------------------- Anthropic
  'claude-fable-5-2': anthropic(8, 10, 16, 0.2, 40),
  'claude-mythos-5-2': anthropic(8, 10, 16, 0.2, 40),
  'claude-fable-5-1': anthropic(10, 12.5, 20, 0.25, 50),
  'claude-mythos-5-1': anthropic(10, 12.5, 20, 0.25, 50),
  'claude-fable-5': anthropic(10, 12.5, 20, 1, 50),
  'claude-mythos-5': anthropic(10, 12.5, 20, 1, 50),
  'claude-opus-5-5': anthropic(4, 5, 8, 0.2, 20),
  'claude-opus-5': anthropic(5, 6.25, 10, 0.5, 25),
  'claude-opus-4-8': anthropic(5, 6.25, 10, 0.5, 25),
  'claude-opus-4-7': anthropic(5, 6.25, 10, 0.5, 25),
  'claude-opus-4-6': anthropic(5, 6.25, 10, 0.5, 25),
  'claude-opus-4-5': anthropic(5, 6.25, 10, 0.5, 25),
  'claude-opus-4-1': anthropic(15, 18.75, 30, 1.5, 75),
  'claude-opus-4': anthropic(15, 18.75, 30, 1.5, 75),
  'claude-sonnet-5-5': anthropic(2, 2.5, 4, 0.1, 10),
  'claude-sonnet-5': anthropic(2, 2.5, 4, 0.2, 10),
  'claude-sonnet-4-6': anthropic(3, 3.75, 6, 0.3, 15),
  'claude-sonnet-4-5': anthropic(3, 3.75, 6, 0.3, 15),
  'claude-sonnet-4': anthropic(3, 3.75, 6, 0.3, 15),
  'claude-haiku-5-5': {
    ...anthropic(0.1, 0.125, 0.2, 0.01, 0.5),
    longContext: { threshold: 100_000, input: 0.5, cacheWrite: 0.625, cacheWrite1h: 1, cachedInput: 0.05, output: 2.5 },
  },
  'claude-haiku-4-5': anthropic(1, 1.25, 2, 0.1, 5),
  'claude-3-7-sonnet': anthropic(3, 3.75, 6, 0.3, 15, LEGACY),
  'claude-3-5-sonnet': anthropic(3, 3.75, 6, 0.3, 15, LEGACY),
  'claude-3-5-haiku': anthropic(0.8, 1, 1.6, 0.08, 4, LEGACY),
  'claude-3-opus': anthropic(15, 18.75, 30, 1.5, 75, LEGACY),
  'claude-3-haiku': anthropic(0.25, 0.3, 0.5, 0.03, 1.25, LEGACY),

  // ---------------------------------------------------------------- Google
  'gemini-4-carbon': google(4, 20, 0.2),
  'gemini-4-neon': google(3, 15, 0.15),
  'gemini-4-hydrogen': google(1.5, 7.5, 0.075),
  'gemini-4-argon': google(4, 20, 0.2, { note: 'deprecated, routed to gemini-4-carbon' }),
  'gemini-3.8-flash': GEMINI_FLASH_2027,
  'gemini-3.6-flash': GEMINI_FLASH_2027,
  'gemini-3.5-flash-lite': google(0.3, 2.5, 0.03),
  'gemini-3.1-pro': google(2, 12, 0.2, {
    longContext: { threshold: 200_000, input: 4, output: 18, cachedInput: 0.4 },
  }),
  'gemini-3.1-flash-lite': google(0.25, 1.5, 0.025),
  'gemini-3-flash': google(0.5, 3, 0.05),
  'gemini-2.5-pro': google(1.25, 10, 0.125, {
    longContext: { threshold: 200_000, input: 2.5, output: 15, cachedInput: 0.25 },
    note: LEGACY,
  }),
  'gemini-2.5-flash-lite': google(0.1, 0.4, 0.01),
  'gemini-2.5-flash': google(0.3, 2.5, 0.03, { note: LEGACY }),
  'gemini-2.0-flash-lite': google(0.075, 0.3, undefined, { note: LEGACY }),
  'gemini-2.0-flash': google(0.1, 0.4, 0.025, { note: LEGACY }),
  'gemini-embedding-2': google(0.2, 0, undefined),
  'gemini-embedding-001': google(0.15, 0, undefined),
};
