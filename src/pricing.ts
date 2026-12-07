import { DEFAULT_PRICING } from './pricing-data.js';
import type { CostBreakdown, ModelPrice, PricingTable, TokenPrices, TokenUsage } from './types.js';

/**
 * Normalizes a model id as returned by an SDK or a cloud platform, e.g.
 * `models/gemini-3-flash` → `gemini-3-flash`,
 * `us.anthropic.claude-opus-5-5-v1:0` → `claude-opus-5-5`.
 */
export function normalizeModelName(model: string): string {
  let m = model.trim().toLowerCase();
  m = m.replace(/^models\//, ''); // Gemini API
  m = m.replace(/^(?:openai|anthropic|google|gemini)\//, ''); // router-style prefixes
  m = m.replace(/^(?:[a-z]{2}|global|apac)\.(?=anthropic\.)/, ''); // Bedrock cross-region inference profiles
  m = m.replace(/^anthropic\./, ''); // Bedrock
  m = m.replace(/-v\d+(?::\d+)?$/, ''); // Bedrock version suffix
  return m;
}

const SEPARATORS = new Set(['-', '@', ':']);
const MAX_CACHED_MATCHES = 1000;

function round(value: number): number {
  return Math.round(value * 1e10) / 1e10;
}

export interface PriceMatch {
  /** Key of the price list entry that matched. */
  key: string;
  price: ModelPrice;
}

export interface PricingOptions {
  /** Start from the built-in price list (default `true`). */
  includeDefaults?: boolean;
}

/**
 * A price list with model-name matching.
 *
 * A model matches an entry when its normalized name equals the entry's key, or starts with the key
 * followed by `-`, `@` or `:` (so dated snapshots such as `gpt-4o-2024-08-06` or
 * `claude-haiku-4-5-20251001` use their family's price). The longest matching key wins.
 */
export class Pricing {
  private readonly table = new Map<string, ModelPrice>();
  private keysByLength: string[] = [];
  /** Results of `find()` by the model name as given; emptied whenever the list changes. */
  private readonly matches = new Map<string, PriceMatch | null>();

  constructor(overrides: PricingTable = {}, options: PricingOptions = {}) {
    if (options.includeDefaults !== false) {
      for (const [model, price] of Object.entries(DEFAULT_PRICING)) this.table.set(model, price);
    }
    for (const [model, price] of Object.entries(overrides)) this.table.set(normalizeModelName(model), price);
    this.reindex();
  }

  /** Adds or replaces the price of a model. */
  set(model: string, price: ModelPrice): this {
    this.table.set(normalizeModelName(model), price);
    this.reindex();
    return this;
  }

  /** Removes a model from the price list. */
  delete(model: string): boolean {
    const deleted = this.table.delete(normalizeModelName(model));
    this.reindex();
    return deleted;
  }

  /** Finds the price list entry used for a model, or `undefined` if the model is unknown. */
  find(model: string): PriceMatch | undefined {
    let match = this.matches.get(model);
    if (match === undefined) {
      match = this.match(normalizeModelName(model));
      // An app sees a handful of model names; the limit only guards against unbounded growth.
      if (this.matches.size >= MAX_CACHED_MATCHES) this.matches.clear();
      this.matches.set(model, match);
    }
    return match ?? undefined;
  }

  /** Price list entry of a model, or `undefined` if the model is unknown. */
  get(model: string): ModelPrice | undefined {
    return this.find(model)?.price;
  }

  has(model: string): boolean {
    return this.find(model) !== undefined;
  }

  /** All entries, sorted by provider and name. */
  list(): Array<{ model: string; price: ModelPrice }> {
    return [...this.table.entries()]
      .map(([model, price]) => ({ model, price }))
      .sort((a, b) => String(a.price.provider ?? '').localeCompare(String(b.price.provider ?? '')) || a.model.localeCompare(b.model));
  }

  /**
   * Cost of a request in USD, or `null` if the model is unknown.
   * @param at when the request was made; selects scheduled price changes (default: now).
   */
  calculate(model: string, usage: TokenUsage, at: Date = new Date()): CostBreakdown | null {
    const price = this.get(model);
    return price ? costFromPrice(price, usage, at) : null;
  }

  toJSON(): PricingTable {
    return Object.fromEntries(this.table);
  }

  private match(name: string): PriceMatch | null {
    const exact = this.table.get(name);
    if (exact) return { key: name, price: exact };
    for (const key of this.keysByLength) {
      if (name.length > key.length && name.startsWith(key) && SEPARATORS.has(name[key.length]!)) {
        return { key, price: this.table.get(key)! };
      }
    }
    return null;
  }

  private reindex(): void {
    this.keysByLength = [...this.table.keys()].sort((a, b) => b.length - a.length);
    this.matches.clear();
  }
}

/** Prices that apply to a request: scheduled changes and long-context tiers resolved. */
export function effectivePrices(price: ModelPrice, usage: TokenUsage, at: Date = new Date()): TokenPrices {
  let prices: TokenPrices = {
    input: price.input,
    output: price.output,
    cachedInput: price.cachedInput,
    cacheWrite: price.cacheWrite,
    cacheWrite1h: price.cacheWrite1h,
  };
  if (price.schedule) {
    const time = at.getTime();
    const due = price.schedule
      .filter((change) => Date.parse(change.from) <= time)
      .sort((a, b) => Date.parse(a.from) - Date.parse(b.from));
    for (const { from: _from, ...change } of due) prices = { ...prices, ...definedOnly(change) };
  }
  if (price.longContext && usage.inputTokens > price.longContext.threshold) {
    const { threshold: _threshold, ...longPrices } = price.longContext;
    prices = { ...prices, ...definedOnly(longPrices) };
  }
  return prices;
}

/** Cost of a request for a given price list entry. */
export function costFromPrice(price: ModelPrice, usage: TokenUsage, at: Date = new Date()): CostBreakdown {
  const p = effectivePrices(price, usage, at);
  const input = Math.max(0, usage.inputTokens || 0);
  const cached = clamp(usage.cachedInputTokens, input);
  const cacheWrite = clamp(usage.cacheWriteTokens, input - cached);
  const cacheWrite1h = clamp(usage.cacheWrite1hTokens, cacheWrite);
  const uncached = input - cached - cacheWrite;
  const output = Math.max(0, usage.outputTokens || 0);

  const inputCost = (uncached * p.input) / 1e6;
  const cachedCost = (cached * (p.cachedInput ?? p.input)) / 1e6;
  const cacheWriteCost =
    ((cacheWrite - cacheWrite1h) * (p.cacheWrite ?? p.input) +
      cacheWrite1h * (p.cacheWrite1h ?? p.cacheWrite ?? p.input)) /
    1e6;
  const outputCost = (output * p.output) / 1e6;

  return {
    input: round(inputCost),
    cachedInput: round(cachedCost),
    cacheWrite: round(cacheWriteCost),
    output: round(outputCost),
    total: round(inputCost + cachedCost + cacheWriteCost + outputCost),
    currency: 'USD',
  };
}

let defaultPricing: Pricing | undefined;

/** Shared instance with the built-in price list. */
export function getDefaultPricing(): Pricing {
  return (defaultPricing ??= new Pricing());
}

/**
 * Cost of a request in USD using the built-in price list (or `options.pricing`).
 * Returns `null` for unknown models.
 *
 * @example
 * calculateCost('gpt-4o', { inputTokens: 1200, outputTokens: 300 })?.total // 0.006
 */
export function calculateCost(
  model: string,
  usage: TokenUsage,
  options: { pricing?: Pricing; at?: Date } = {},
): CostBreakdown | null {
  return (options.pricing ?? getDefaultPricing()).calculate(model, usage, options.at);
}

function clamp(value: number | undefined, max: number): number {
  return Math.min(Math.max(0, value || 0), Math.max(0, max));
}

function definedOnly<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}
