/** Known providers. Any other string is accepted for custom/self-hosted providers. */
export type Provider = 'openai' | 'anthropic' | 'google' | (string & {});

/**
 * Provider-independent token usage of a single request.
 *
 * `inputTokens` and `outputTokens` are totals; the other fields are subsets of them
 * that are billed at a different rate.
 */
export interface TokenUsage {
  /** All input (prompt) tokens, including tokens read from or written to the cache. */
  inputTokens: number;
  /** All output tokens, including reasoning / thinking tokens. */
  outputTokens: number;
  /** Subset of `inputTokens` served from the prompt cache. */
  cachedInputTokens?: number;
  /** Subset of `inputTokens` written to the prompt cache (Anthropic). Includes `cacheWrite1hTokens`. */
  cacheWriteTokens?: number;
  /** Subset of `cacheWriteTokens` written to the 1-hour cache (Anthropic). */
  cacheWrite1hTokens?: number;
  /** Subset of `outputTokens` spent on reasoning / thinking. */
  reasoningTokens?: number;
}

/** Prices in USD per 1 million tokens. */
export interface TokenPrices {
  input: number;
  output: number;
  /** Price of cached input tokens. Defaults to `input` when missing. */
  cachedInput?: number;
  /** Price of tokens written to the (5-minute) cache. Defaults to `input` when missing. */
  cacheWrite?: number;
  /** Price of tokens written to the 1-hour cache. Defaults to `cacheWrite` when missing. */
  cacheWrite1h?: number;
}

/** Price list entry of a single model. */
export interface ModelPrice extends TokenPrices {
  provider?: Provider;
  /**
   * Higher prices applied to the whole request when its input exceeds `threshold` tokens
   * (e.g. Gemini Pro above 200k tokens, Claude Haiku 5.5 above 100k tokens).
   */
  longContext?: TokenPrices & { threshold: number };
  /**
   * Price changes scheduled for a date. The entry with the latest `from` that is not after
   * the request's timestamp overrides the base prices.
   */
  schedule?: Array<Partial<TokenPrices> & { from: string }>;
  /** Free-form note shown by the CLI (e.g. "legacy model"). */
  note?: string;
}

export type PricingTable = Record<string, ModelPrice>;

/** Cost of a request split by token category, in USD. */
export interface CostBreakdown {
  input: number;
  cachedInput: number;
  cacheWrite: number;
  output: number;
  total: number;
  currency: 'USD';
}

/** One tracked request, as stored and exported. */
export interface UsageRecord {
  id: string;
  /** ISO-8601 timestamp of when the request finished. */
  timestamp: string;
  provider: Provider;
  model: string;
  /** SDK method that produced the record, e.g. `chat.completions.create`. */
  operation?: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  /** Total cost in USD, or `null` when the model has no known price. */
  cost: number | null;
  costBreakdown?: CostBreakdown;
  durationMs?: number;
  stream?: boolean;
  /** Provider's request / response id, when available. */
  requestId?: string;
  tags: Record<string, string>;
}

/** Input accepted by `LLMTracker.track()`. */
export interface TrackInput extends TokenUsage {
  model: string;
  provider?: Provider;
  operation?: string;
  durationMs?: number;
  stream?: boolean;
  requestId?: string;
  tags?: Record<string, string>;
  timestamp?: Date | string;
}

/** Options accepted by the `wrap*` methods. */
export interface WrapOptions {
  /** Tags added to every record produced by this client. */
  tags?: Record<string, string>;
}

/** Filter used by `getRecords()`, `summary()` and the exporters. */
export interface RecordFilter {
  since?: Date | string;
  until?: Date | string;
  provider?: Provider;
  /** Exact model name, or a function. */
  model?: string | ((model: string) => boolean);
  /** All given tags must match. */
  tags?: Record<string, string>;
}

export type GroupBy = 'model' | 'provider' | 'day' | 'month' | 'operation' | `tag:${string}`;

export interface UsageTotals {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  /** Sum of the costs of priced requests, in USD. */
  cost: number;
  /** Number of requests whose model has no known price (their cost is not included). */
  unpricedRequests: number;
}

export interface UsageGroup extends UsageTotals {
  key: string;
}

export interface UsageSummary extends UsageTotals {
  /** Timestamp of the first and last matching record. */
  from?: string;
  to?: string;
  groupBy?: GroupBy;
  /** Groups sorted by cost, then by request count (descending). */
  groups: UsageGroup[];
}

export interface SummaryOptions extends RecordFilter {
  groupBy?: GroupBy;
}
