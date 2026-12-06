import { describe, expect, it } from 'vitest';
import { DEFAULT_PRICING, Pricing, calculateCost, normalizeModelName } from '../src/index.js';

describe('normalizeModelName', () => {
  it.each([
    ['models/gemini-3-flash-preview', 'gemini-3-flash-preview'],
    ['us.anthropic.claude-opus-5-5-v1:0', 'claude-opus-5-5'],
    ['anthropic.claude-haiku-4-5-20251001-v1:0', 'claude-haiku-4-5-20251001'],
    ['openai/GPT-4o', 'gpt-4o'],
    ['  gpt-5.4-mini ', 'gpt-5.4-mini'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeModelName(input)).toBe(expected);
  });
});

describe('Pricing.find', () => {
  const pricing = new Pricing();

  it('matches exact names', () => {
    expect(pricing.find('gpt-4o')?.key).toBe('gpt-4o');
  });

  it('matches dated snapshots to their family, longest key first', () => {
    expect(pricing.find('gpt-4o-2024-08-06')?.key).toBe('gpt-4o');
    expect(pricing.find('gpt-4o-mini-2024-07-18')?.key).toBe('gpt-4o-mini');
    expect(pricing.find('claude-sonnet-4-5-20250929')?.key).toBe('claude-sonnet-4-5');
    expect(pricing.find('claude-opus-4-20250514')?.key).toBe('claude-opus-4');
    expect(pricing.find('gemini-3.1-pro-preview')?.key).toBe('gemini-3.1-pro');
    expect(pricing.find('gemini-2.5-flash-lite-preview-09-2025')?.key).toBe('gemini-2.5-flash-lite');
  });

  it('does not match a key followed by something other than a separator', () => {
    expect(pricing.find('gpt-5.45')).toBeUndefined();
    expect(pricing.find('o30')).toBeUndefined();
  });

  it('returns undefined for unknown models', () => {
    expect(pricing.find('my-local-llama')).toBeUndefined();
    expect(pricing.calculate('my-local-llama', { inputTokens: 1, outputTokens: 1 })).toBeNull();
  });

  it('accepts overrides and additions', () => {
    const custom = new Pricing({ 'my-local-llama': { input: 0, output: 0 }, 'GPT-4o': { input: 1, output: 2 } });
    expect(custom.get('my-local-llama')).toEqual({ input: 0, output: 0 });
    expect(custom.calculate('gpt-4o', { inputTokens: 1_000_000, outputTokens: 1_000_000 })?.total).toBe(3);
  });

  it('can start from an empty list', () => {
    const empty = new Pricing({}, { includeDefaults: false });
    expect(empty.list()).toHaveLength(0);
    empty.set('x', { input: 1, output: 1 });
    expect(empty.has('x-2026')).toBe(true);
    expect(empty.delete('x')).toBe(true);
  });

  it('has a provider for every built-in entry', () => {
    for (const [model, price] of Object.entries(DEFAULT_PRICING)) {
      expect(['openai', 'anthropic', 'google'], model).toContain(price.provider);
      expect(price.input, model).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('calculateCost', () => {
  it('prices input and output tokens', () => {
    const cost = calculateCost('gpt-4o', { inputTokens: 1200, outputTokens: 300 })!;
    expect(cost.input).toBeCloseTo(0.003, 10);
    expect(cost.output).toBeCloseTo(0.003, 10);
    expect(cost.total).toBeCloseTo(0.006, 10);
    expect(cost.currency).toBe('USD');
  });

  it('prices cached input separately (OpenAI)', () => {
    // gpt-5.4-mini: $0.75 input, $0.075 cached, $4.50 output
    const cost = calculateCost('gpt-5.4-mini', { inputTokens: 100, cachedInputTokens: 40, outputTokens: 20 })!;
    expect(cost.input).toBeCloseTo((60 * 0.75) / 1e6, 12);
    expect(cost.cachedInput).toBeCloseTo((40 * 0.075) / 1e6, 12);
    expect(cost.total).toBeCloseTo(0.000138, 12);
  });

  it('prices cache reads, 5-minute and 1-hour cache writes (Anthropic)', () => {
    // claude-opus-5-5: $4 input, $5 5m write, $8 1h write, $0.20 read, $20 output
    const cost = calculateCost('claude-opus-5-5', {
      inputTokens: 10 + 1000 + 500,
      cachedInputTokens: 1000,
      cacheWriteTokens: 500,
      cacheWrite1hTokens: 100,
      outputTokens: 20,
    })!;
    expect(cost.input).toBeCloseTo(40 / 1e6, 12);
    expect(cost.cachedInput).toBeCloseTo(200 / 1e6, 12);
    expect(cost.cacheWrite).toBeCloseTo((400 * 5 + 100 * 8) / 1e6, 12);
    expect(cost.output).toBeCloseTo(400 / 1e6, 12);
  });

  it('falls back to the input price when no cache price is listed', () => {
    const cost = calculateCost('gpt-5-pro', { inputTokens: 1_000_000, cachedInputTokens: 1_000_000, outputTokens: 0 })!;
    expect(cost.total).toBe(15);
  });

  it('applies long-context prices above the threshold', () => {
    const below = calculateCost('gemini-3.1-pro-preview', { inputTokens: 200_000, outputTokens: 1_000_000 })!;
    const above = calculateCost('gemini-3.1-pro-preview', { inputTokens: 200_001, outputTokens: 1_000_000 })!;
    expect(below.output).toBe(12);
    expect(above.output).toBe(18);
    expect(above.input).toBeCloseTo((200_001 * 4) / 1e6, 10);

    const haiku = calculateCost('claude-haiku-5-5', { inputTokens: 150_000, outputTokens: 0 })!;
    expect(haiku.input).toBeCloseTo((150_000 * 0.5) / 1e6, 10);
  });

  it('applies scheduled price changes by date', () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 0 };
    expect(calculateCost('gemini-3.8-flash', usage, { at: new Date('2026-12-31T23:59:59Z') })!.total).toBe(0.75);
    expect(calculateCost('gemini-3.8-flash', usage, { at: new Date('2027-01-01T00:00:00Z') })!.total).toBe(1.5);
  });

  it('never prices more cached tokens than input tokens', () => {
    const cost = calculateCost('gpt-4o', { inputTokens: 10, cachedInputTokens: 50, outputTokens: 0 })!;
    expect(cost.input).toBe(0);
    expect(cost.cachedInput).toBeCloseTo((10 * 1.25) / 1e6, 12);
  });

  it('treats invalid counts as zero', () => {
    const cost = calculateCost('gpt-4o', { inputTokens: Number.NaN, outputTokens: -5 })!;
    expect(cost.total).toBe(0);
  });
});
