import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { runCli } from '../src/cli.js';
import { EXCEL_CSV, LLMTracker, toCSV } from '../src/index.js';

const dir = mkdtempSync(join(tmpdir(), 'llm-tracker-csv-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function tracker(): LLMTracker {
  const t = new LLMTracker();
  t.track({ model: 'gpt-4o', inputTokens: 1200, outputTokens: 300, tags: { funkcja: 'czat; główna' } });
  return t;
}

describe('CSV options', () => {
  it('writes the Excel (Polish) format: semicolons, decimal comma, BOM', () => {
    const csv = tracker().exportCSV(EXCEL_CSV);
    expect(csv.startsWith('﻿id;timestamp;provider;model;')).toBe(true);
    const row = csv.split('\r\n')[1]!.split(';');
    expect(row[11]).toBe('0,006'); // cost
    expect(row[5]).toBe('1200'); // inputTokens: integers stay unchanged
    // A field containing the delimiter is quoted.
    expect(csv).toContain('"{""funkcja"":""czat; główna""}"');
  });

  it('never writes numbers in exponent notation', () => {
    const t = new LLMTracker();
    t.track({ model: 'gpt-6-luna', inputTokens: 1, outputTokens: 0 }); // $0.0000001
    const cost = toCSV(t.getRecords()).split('\r\n')[1]!.split(',')[11];
    expect(cost).toBe('0.0000001');
    expect(toCSV(t.getRecords(), { delimiter: ';', decimalSeparator: ',' }).split('\r\n')[1]!.split(';')[11]).toBe('0,0000001');
  });

  it('keeps the default RFC 4180 format', () => {
    const csv = tracker().exportCSV();
    expect(csv.startsWith('id,timestamp,')).toBe(true);
    expect(csv.split('\r\n')[1]!.split(',')[11]).toBe('0.006');
  });

  it('rejects ambiguous settings', () => {
    const records = tracker().getRecords();
    expect(() => toCSV(records, { delimiter: '' })).toThrow(TypeError);
    expect(() => toCSV(records, { delimiter: '"' })).toThrow(TypeError);
    expect(() => toCSV(records, { decimalSeparator: ',' })).toThrow(/differ/);
  });

  it('is available in the CLI as --excel', () => {
    const log = join(dir, 'usage.jsonl');
    new LLMTracker({ logFile: log }).track({ model: 'gpt-4o', inputTokens: 1200, outputTokens: 300 });
    const out = join(dir, 'excel.csv');
    let stderr = '';
    const io = { out: () => undefined, err: (t: string) => (stderr += t) };
    expect(runCli(['export', log, '--excel', '--out', out], io)).toBe(0);
    expect(readFileSync(out, 'utf8').startsWith('﻿id;')).toBe(true);
    expect(runCli(['export', log, '--excel', '--format', 'json'], io)).toBe(2);
    expect(stderr).toContain('--excel works only with --format csv');
  });
});
