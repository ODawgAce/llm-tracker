import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCli } from '../src/cli.js';
import { LLMTracker } from '../src/index.js';

let dir: string;
let log: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'llm-tracker-cli-'));
  log = join(dir, 'usage.jsonl');
  const tracker = new LLMTracker({ logFile: log, warnOnUnknownModel: false });
  tracker.track({ model: 'gpt-4o', inputTokens: 1000, outputTokens: 100, timestamp: '2026-12-01T10:00:00Z', tags: { feature: 'chat' } });
  tracker.track({ model: 'claude-opus-5-5', inputTokens: 1000, outputTokens: 1000, timestamp: '2026-12-02T10:00:00Z', tags: { feature: 'search' } });
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

function run(...args: string[]) {
  let stdout = '';
  let stderr = '';
  const code = runCli(args, { out: (t) => (stdout += t), err: (t) => (stderr += t) });
  return { code, stdout, stderr };
}

describe('CLI', () => {
  it('prints help and version', () => {
    expect(run('--help').stdout).toContain('Usage:');
    expect(run().stdout).toContain('Usage:');
    expect(run('--version').stdout).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('reports a log grouped by model', () => {
    const { code, stdout } = run('report', log, '--group-by', 'model');
    expect(code).toBe(0);
    expect(stdout).toContain('Requests: 2');
    expect(stdout).toMatch(/claude-opus-5-5\s+1/);
  });

  it('reports as JSON with filters', () => {
    const { stdout } = run('report', log, '--json', '--tag', 'feature=chat', '--since', '2026-12-01');
    const summary = JSON.parse(stdout);
    expect(summary.requests).toBe(1);
    expect(summary.cost).toBeCloseTo(0.0035, 10);
  });

  it('exports CSV to stdout and JSON to a file', () => {
    const csv = run('export', log, '--provider', 'openai');
    expect(csv.stdout.trimEnd().split('\r\n')).toHaveLength(2);

    const out = join(dir, 'export', 'usage.json');
    const result = run('export', log, '--format', 'json', '--out', out);
    expect(result.stdout).toContain('Exported 2 record(s)');
    expect(JSON.parse(readFileSync(out, 'utf8'))).toHaveLength(2);
  });

  it('calculates the cost of a request', () => {
    const { code, stdout } = run('cost', 'gpt-4o-2024-08-06', '--input', '1,200', '--output', '300');
    expect(code).toBe(0);
    expect(stdout).toContain('priced as gpt-4o');
    expect(stdout).toContain('Total:        $0.006000');
    expect(JSON.parse(run('cost', 'gpt-4o', '--input', '1000000', '--output', '0', '--json').stdout).cost.total).toBe(2.5);
  });

  it('lists models', () => {
    const { stdout } = run('models', '--provider', 'google');
    expect(stdout).toContain('gemini-3-flash');
    expect(stdout).not.toContain('gpt-4o');
    expect(Object.keys(JSON.parse(run('models', '--json').stdout)).length).toBeGreaterThan(50);
  });

  it('fails with a usage error on bad input', () => {
    expect(run('frobnicate').code).toBe(2);
    expect(run('report').code).toBe(2);
    expect(run('report', log, '--group-by', 'colour').code).toBe(2);
    expect(run('report', log, '--since', 'yesterday-ish').code).toBe(2);
    expect(run('cost', 'gpt-4o', '--input', '1').stderr).toContain('--output is required');
    expect(run('--nope').code).toBe(2);
    const unknown = run('cost', 'my-model', '--input', '1', '--output', '1');
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain('Unknown model');
  });
});
