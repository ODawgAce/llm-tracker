import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JsonlFileStorage, LLMTracker, Pricing, toCSV } from '../src/index.js';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'llm-tracker-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('LLMTracker.track', () => {
  it('creates a record with cost, provider and totals', () => {
    const tracker = new LLMTracker();
    const record = tracker.track({ model: 'gpt-4o', inputTokens: 1200, outputTokens: 300 });
    expect(record).toMatchObject({
      provider: 'openai',
      model: 'gpt-4o',
      inputTokens: 1200,
      outputTokens: 300,
      cachedInputTokens: 0,
      totalTokens: 1500,
      tags: {},
    });
    expect(record.cost).toBeCloseTo(0.006, 10);
    expect(record.costBreakdown?.total).toBe(record.cost);
    expect(record.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(Date.parse(record.timestamp)).not.toBeNaN();
    expect(tracker.getRecords()).toEqual([record]);
  });

  it('records unknown models with a null cost and warns once', () => {
    const tracker = new LLMTracker();
    const warnings: Error[] = [];
    tracker.on('warning', (w) => warnings.push(w));
    const a = tracker.track({ model: 'local-llama', inputTokens: 10, outputTokens: 10 });
    tracker.track({ model: 'local-llama', inputTokens: 10, outputTokens: 10 });
    expect(a.cost).toBeNull();
    expect(a.provider).toBe('unknown');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.message).toContain('local-llama');
  });

  it('falls back to console.warn without a warning listener, and can be silenced', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    new LLMTracker().track({ model: 'nope', inputTokens: 1, outputTokens: 1 });
    new LLMTracker({ warnOnUnknownModel: false }).track({ model: 'nope', inputTokens: 1, outputTokens: 1 });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('uses custom prices', () => {
    const tracker = new LLMTracker({ pricing: { 'local-llama': { input: 1, output: 2, provider: 'ollama' } } });
    const record = tracker.track({ model: 'local-llama', inputTokens: 1_000_000, outputTokens: 1_000_000 });
    expect(record.cost).toBe(3);
    expect(record.provider).toBe('ollama');

    const shared = new Pricing({}, { includeDefaults: false });
    expect(new LLMTracker({ pricing: shared }).pricing).toBe(shared);
  });

  it('rejects a missing model', () => {
    expect(() => new LLMTracker().track({ model: '', inputTokens: 1, outputTokens: 1 })).toThrow(TypeError);
  });

  it('uses the given timestamp for the record and for scheduled prices', () => {
    const tracker = new LLMTracker();
    const record = tracker.track({
      model: 'gemini-3.8-flash',
      inputTokens: 1_000_000,
      outputTokens: 0,
      timestamp: '2027-02-01T10:00:00Z',
    });
    expect(record.timestamp).toBe('2027-02-01T10:00:00.000Z');
    expect(record.cost).toBe(1.5);
  });

  it('emits record events and logs when asked to', () => {
    const lines: string[] = [];
    const tracker = new LLMTracker({ log: (_record, line) => lines.push(line) });
    const listener = vi.fn();
    tracker.on('record', listener);
    tracker.track({ model: 'gpt-4o', inputTokens: 1000, outputTokens: 100, durationMs: 42 });
    expect(listener).toHaveBeenCalledOnce();
    expect(lines[0]).toBe('[llm-tracker] openai gpt-4o · 1,000 in / 100 out · $0.003500 · 42 ms');

    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    new LLMTracker({ log: true }).track({ model: 'gpt-4o', inputTokens: 1, outputTokens: 1 });
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });
});

describe('tags', () => {
  it('merges tracker tags, withTags() context and per-call tags', async () => {
    const tracker = new LLMTracker({ tags: { app: 'demo', env: 'dev' } });
    const record = await tracker.withTags({ env: 'test', feature: 'chat' }, async () => {
      await Promise.resolve();
      return tracker.withTags({ user: '7' }, () =>
        tracker.track({ model: 'gpt-4o', inputTokens: 1, outputTokens: 1, tags: { feature: 'override' } }),
      );
    });
    expect(record.tags).toEqual({ app: 'demo', env: 'test', feature: 'override', user: '7' });
    expect(tracker.track({ model: 'gpt-4o', inputTokens: 1, outputTokens: 1 }).tags).toEqual({ app: 'demo', env: 'dev' });
  });
});

describe('summary and report', () => {
  function seeded(): LLMTracker {
    const tracker = new LLMTracker({ warnOnUnknownModel: false });
    tracker.track({ model: 'gpt-4o', inputTokens: 1000, outputTokens: 100, timestamp: '2026-12-01T10:00:00Z', tags: { feature: 'chat' } });
    tracker.track({ model: 'gpt-4o', inputTokens: 2000, outputTokens: 200, timestamp: '2026-12-02T10:00:00Z', tags: { feature: 'search' } });
    tracker.track({ model: 'claude-opus-5-5', inputTokens: 1000, cachedInputTokens: 500, outputTokens: 1000, timestamp: '2026-12-02T11:00:00Z', tags: { feature: 'chat' } });
    tracker.track({ model: 'local-llama', inputTokens: 5, outputTokens: 5, timestamp: '2026-12-03T00:00:00Z' });
    return tracker;
  }

  it('sums all records', () => {
    const s = seeded().summary();
    expect(s.requests).toBe(4);
    expect(s.inputTokens).toBe(4005);
    expect(s.cachedInputTokens).toBe(500);
    expect(s.unpricedRequests).toBe(1);
    expect(s.cost).toBeCloseTo(0.0035 + 0.007 + (500 * 4 + 500 * 0.2 + 1000 * 20) / 1e6, 10);
    expect(s.from).toBe('2026-12-01T10:00:00.000Z');
    expect(s.to).toBe('2026-12-03T00:00:00.000Z');
    expect(s.groups).toEqual([]);
  });

  it('groups by model (sorted by cost) and by day (sorted by date)', () => {
    const tracker = seeded();
    expect(tracker.summary({ groupBy: 'model' }).groups.map((g) => g.key)).toEqual(['claude-opus-5-5', 'gpt-4o', 'local-llama']);
    expect(tracker.summary({ groupBy: 'day' }).groups.map((g) => [g.key, g.requests])).toEqual([
      ['2026-12-01', 1],
      ['2026-12-02', 2],
      ['2026-12-03', 1],
    ]);
    expect(tracker.summary({ groupBy: 'tag:feature' }).groups.map((g) => [g.key, g.requests])).toEqual([
      ['chat', 2],
      ['search', 1],
      ['(none)', 1],
    ]);
    expect(tracker.summary({ groupBy: 'provider' }).groups.map((g) => g.key)).toEqual(['anthropic', 'openai', 'unknown']);
  });

  it('filters by date, provider, model and tags', () => {
    const tracker = seeded();
    expect(tracker.summary({ since: '2026-12-02' }).requests).toBe(3);
    expect(tracker.summary({ until: new Date('2026-12-02T10:30:00Z') }).requests).toBe(2);
    expect(tracker.summary({ provider: 'openai' }).requests).toBe(2);
    expect(tracker.summary({ model: (m) => m.startsWith('claude') }).requests).toBe(1);
    expect(tracker.summary({ tags: { feature: 'chat' } }).requests).toBe(2);
    expect(tracker.totalCost).toBe(tracker.summary().cost);
  });

  it('formats a readable report', () => {
    const report = seeded().report({ groupBy: 'model' });
    expect(report).toContain('LLM usage report');
    expect(report).toContain('Requests: 4');
    expect(report).toContain('1 request(s) used a model with no known price');
    expect(report).toMatch(/claude-opus-5-5\s+1\s+1,000\s+500\s+1,000\s+\$0\.0221/);
    expect(report).toContain('* includes requests with no known price');
  });
});

describe('export', () => {
  it('exports CSV with escaping and a header row', () => {
    const tracker = new LLMTracker();
    tracker.track({ model: 'gpt-4o', inputTokens: 1, outputTokens: 2, tags: { note: 'a, "quoted" value' } });
    const csv = tracker.exportCSV();
    const [header, row] = csv.trimEnd().split('\r\n');
    expect(header).toBe(
      'id,timestamp,provider,model,operation,inputTokens,cachedInputTokens,cacheWriteTokens,outputTokens,reasoningTokens,totalTokens,cost,inputCost,cachedInputCost,cacheWriteCost,outputCost,durationMs,stream,requestId,tags',
    );
    expect(row).toContain(',openai,gpt-4o,,1,0,0,2,0,3,');
    expect(row!.endsWith(',"{""note"":""a, \\""quoted\\"" value""}"')).toBe(true);
    expect(toCSV([])).toBe(header + '\r\n');
  });

  it('exports JSON and writes files', () => {
    const dir = tempDir();
    const tracker = new LLMTracker();
    tracker.track({ model: 'gpt-4o', inputTokens: 1, outputTokens: 2 });
    tracker.track({ model: 'claude-opus-5-5', inputTokens: 1, outputTokens: 2 });
    const json = tracker.exportJSON({ provider: 'anthropic', path: join(dir, 'out', 'usage.json') });
    expect(JSON.parse(json)).toHaveLength(1);
    expect(readFileSync(join(dir, 'out', 'usage.json'), 'utf8')).toBe(json);
    tracker.exportCSV({ path: join(dir, 'usage.csv') });
    expect(readFileSync(join(dir, 'usage.csv'), 'utf8').split('\r\n')).toHaveLength(4);
  });
});

describe('JsonlFileStorage', () => {
  it('appends records and loads them again after a restart', () => {
    const file = join(tempDir(), 'logs', 'usage.jsonl');
    const first = new LLMTracker({ logFile: file });
    first.track({ model: 'gpt-4o', inputTokens: 1, outputTokens: 1 });
    first.track({ model: 'gpt-4o', inputTokens: 2, outputTokens: 2 });

    const second = new LLMTracker({ logFile: file });
    expect(second.getRecords().map((r) => r.inputTokens)).toEqual([1, 2]);
    second.track({ model: 'gpt-4o', inputTokens: 3, outputTokens: 3 });
    expect(readFileSync(file, 'utf8').trim().split('\n')).toHaveLength(3);

    second.clear();
    expect(new JsonlFileStorage(file).all()).toEqual([]);
  });

  it('skips malformed lines', async () => {
    const file = join(tempDir(), 'usage.jsonl');
    const { writeFileSync } = await import('node:fs');
    writeFileSync(file, '{"model":"gpt-4o","timestamp":"2026-12-01T00:00:00Z"}\n{broken\n\n');
    expect(new JsonlFileStorage(file).all()).toHaveLength(1);
  });
});
