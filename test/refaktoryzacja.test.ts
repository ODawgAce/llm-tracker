// Testy zachowań wprowadzonych podczas refaktoryzacji (REFAKTORYZACJA.md).
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { JsonlFileStorage, LLMTracker, Pricing, filterRecords, formatUSD } from '../src/index.js';

const dir = mkdtempSync(join(tmpdir(), 'llm-tracker-refactor-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('Pricing: pamięć podręczna dopasowań', () => {
  it('zwraca to samo dopasowanie dla powtarzanej nazwy', () => {
    const pricing = new Pricing();
    const first = pricing.find('gpt-4o-2024-08-06');
    expect(first?.key).toBe('gpt-4o');
    expect(pricing.find('gpt-4o-2024-08-06')).toBe(first);
  });

  it('uwzględnia zmiany cennika po set() i delete()', () => {
    const pricing = new Pricing({}, { includeDefaults: false });
    expect(pricing.find('moj-model-pro')).toBeUndefined(); // zapamiętane „brak ceny”
    pricing.set('moj-model', { input: 1, output: 2 });
    expect(pricing.find('moj-model-pro')?.key).toBe('moj-model');
    pricing.set('moj-model-pro', { input: 3, output: 4 });
    expect(pricing.find('moj-model-pro')?.price.input).toBe(3);
    pricing.delete('moj-model-pro');
    expect(pricing.find('moj-model-pro')?.key).toBe('moj-model');
  });

  it('nie rośnie bez końca przy wielu różnych nazwach', () => {
    const pricing = new Pricing();
    for (let i = 0; i < 2500; i++) pricing.find(`nieznany-model-${i}`);
    expect(pricing.find('claude-sonnet-5-5-20261001')?.key).toBe('claude-sonnet-5-5');
  });
});

describe('JsonlFileStorage', () => {
  it('tworzy folder przy pierwszym zapisie i odtwarza go, gdy zniknie', () => {
    const folder = join(dir, 'nowy', 'podfolder');
    const path = join(folder, 'usage.jsonl');
    const storage = new JsonlFileStorage(path);
    const tracker = new LLMTracker({ storage });
    tracker.track({ model: 'gpt-4o', inputTokens: 10, outputTokens: 5 });
    expect(readFileSync(path, 'utf8').trim().split('\n')).toHaveLength(1);

    rmSync(join(dir, 'nowy'), { recursive: true, force: true });
    tracker.track({ model: 'gpt-4o', inputTokens: 10, outputTokens: 5 });
    expect(existsSync(path)).toBe(true);
    expect(readFileSync(path, 'utf8').trim().split('\n')).toHaveLength(1);
    expect(storage.all()).toHaveLength(2);
  });
});

describe('filterRecords', () => {
  const tracker = new LLMTracker();
  tracker.track({ model: 'gpt-4o', inputTokens: 1, outputTokens: 1, timestamp: '2026-12-01T10:00:00Z', tags: { f: 'a', u: '1' } });
  tracker.track({ model: 'gpt-4o', inputTokens: 1, outputTokens: 1, timestamp: '2026-12-05T10:00:00Z', tags: { f: 'a', u: '2' } });
  tracker.track({ model: 'claude-haiku-5-5', inputTokens: 1, outputTokens: 1, timestamp: '2026-12-06T10:00:00Z', tags: { f: 'b' } });
  const records = tracker.getRecords();

  it('łączy filtry czasu, modelu i kilku tagów', () => {
    expect(filterRecords(records, { tags: { f: 'a', u: '2' } })).toHaveLength(1);
    expect(filterRecords(records, { since: '2026-12-02', model: 'gpt-4o' })).toHaveLength(1);
    expect(filterRecords(records, { until: new Date('2026-12-05T12:00:00Z') })).toHaveLength(2);
    expect(filterRecords(records, { model: (m) => m.startsWith('claude'), provider: 'anthropic' })).toHaveLength(1);
    expect(filterRecords(records)).toHaveLength(3);
  });
});

describe('formatUSD', () => {
  it('dobiera liczbę miejsc po przecinku', () => {
    expect(formatUSD(0)).toBe('$0.00');
    expect(formatUSD(12.5)).toBe('$12.50');
    expect(formatUSD(0.0123)).toBe('$0.0123');
    expect(formatUSD(0.000045)).toBe('$0.000045');
  });
});
