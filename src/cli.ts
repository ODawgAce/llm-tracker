import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import { EXCEL_CSV, toCSV, toJSON, writeTextFile } from './export.js';
import { PRICING_LAST_UPDATED } from './pricing-data.js';
import { Pricing, effectivePrices } from './pricing.js';
import { filterRecords, formatReport, formatUSD, summarize } from './report.js';
import { readJsonl } from './storage.js';
import type { GroupBy, RecordFilter } from './types.js';

export interface CliIO {
  out(text: string): void;
  err(text: string): void;
}

const HELP = `llm-tracker – token and cost reports for LLM API requests

Usage:
  llm-tracker report <log.jsonl> [filters] [--group-by <key>] [--json]
  llm-tracker export <log.jsonl> [filters] [--format csv|json] [--excel] [--out <file>]
  llm-tracker cost <model> --input <tokens> --output <tokens> [--cached <tokens>] [--cache-write <tokens>]
  llm-tracker models [--provider <name>] [--json]

Filters:
  --since <date>       only requests at or after this date (ISO 8601, e.g. 2026-12-01)
  --until <date>       only requests at or before this date
  --provider <name>    openai | anthropic | google | …
  --model <name>       exact model name
  --tag <key=value>    may be repeated; all must match

Group by (report): model, provider, day, month, operation, tag:<key>

Export:
  --excel              CSV for Excel with Polish regional settings (";" separator, decimal comma, UTF-8 BOM)

Options:
  -h, --help           show this help
  -v, --version        show the version
`;

const GROUP_BY = new Set(['model', 'provider', 'day', 'month', 'operation']);

function version(): string {
  const require = createRequire(import.meta.url);
  return (require('../package.json') as { version: string }).version;
}

function parseTags(values: string[] | undefined): Record<string, string> | undefined {
  if (!values?.length) return undefined;
  const tags: Record<string, string> = {};
  for (const value of values) {
    const index = value.indexOf('=');
    if (index <= 0) throw new UsageError(`--tag expects key=value, got "${value}"`);
    tags[value.slice(0, index)] = value.slice(index + 1);
  }
  return tags;
}

function parseDate(value: string | undefined, option: string): string | undefined {
  if (value === undefined) return undefined;
  if (Number.isNaN(Date.parse(value))) throw new UsageError(`${option} expects a date, got "${value}"`);
  return value;
}

function parseCount(value: string | undefined, option: string, required: boolean): number {
  if (value === undefined) {
    if (required) throw new UsageError(`${option} is required`);
    return 0;
  }
  const count = Number(value.replace(/[_,]/g, ''));
  if (!Number.isFinite(count) || count < 0) throw new UsageError(`${option} expects a non-negative number, got "${value}"`);
  return count;
}

class UsageError extends Error {}

/**
 * Runs the CLI with the given arguments (without `node` and the script path).
 * @returns the process exit code.
 */
export function runCli(argv: string[], io: CliIO = { out: (t) => process.stdout.write(t), err: (t) => process.stderr.write(t) }): number {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
        json: { type: 'boolean' },
        since: { type: 'string' },
        until: { type: 'string' },
        provider: { type: 'string' },
        model: { type: 'string' },
        tag: { type: 'string', multiple: true },
        'group-by': { type: 'string' },
        format: { type: 'string' },
        excel: { type: 'boolean' },
        out: { type: 'string', short: 'o' },
        input: { type: 'string' },
        output: { type: 'string' },
        cached: { type: 'string' },
        'cache-write': { type: 'string' },
      },
    });
    const [command, argument] = positionals;

    if (values.version) {
      io.out(version() + '\n');
      return 0;
    }
    if (values.help || !command || command === 'help') {
      io.out(HELP);
      return 0;
    }

    const filter: RecordFilter = {
      since: parseDate(values.since, '--since'),
      until: parseDate(values.until, '--until'),
      provider: values.provider,
      model: values.model,
      tags: parseTags(values.tag),
    };

    switch (command) {
      case 'report': {
        if (!argument) throw new UsageError('report needs the path of a JSON Lines log');
        const groupBy = values['group-by'];
        if (groupBy && !GROUP_BY.has(groupBy) && !/^tag:.+/.test(groupBy)) {
          throw new UsageError(`--group-by expects model, provider, day, month, operation or tag:<key>, got "${groupBy}"`);
        }
        const summary = summarize(readJsonl(argument), { ...filter, groupBy: groupBy as GroupBy | undefined });
        io.out(values.json ? JSON.stringify(summary, null, 2) + '\n' : formatReport(summary) + '\n');
        return 0;
      }

      case 'export': {
        if (!argument) throw new UsageError('export needs the path of a JSON Lines log');
        const format = values.format ?? 'csv';
        if (format !== 'csv' && format !== 'json') throw new UsageError(`--format expects csv or json, got "${format}"`);
        const records = filterRecords(readJsonl(argument), filter);
        if (values.excel && format !== 'csv') throw new UsageError('--excel works only with --format csv');
        const content = format === 'csv' ? toCSV(records, values.excel ? EXCEL_CSV : {}) : toJSON(records);
        if (values.out) {
          writeTextFile(values.out, content);
          io.out(`Exported ${records.length} record(s) to ${values.out}\n`);
        } else {
          io.out(content);
        }
        return 0;
      }

      case 'cost': {
        if (!argument) throw new UsageError('cost needs a model name');
        const usage = {
          inputTokens: parseCount(values.input, '--input', true),
          outputTokens: parseCount(values.output, '--output', true),
          cachedInputTokens: parseCount(values.cached, '--cached', false),
          cacheWriteTokens: parseCount(values['cache-write'], '--cache-write', false),
        };
        const pricing = new Pricing();
        const match = pricing.find(argument);
        if (!match) {
          io.err(`Unknown model "${argument}". Run "llm-tracker models" to list known models.\n`);
          return 1;
        }
        const cost = pricing.calculate(argument, usage)!;
        if (values.json) {
          io.out(JSON.stringify({ model: argument, priceKey: match.key, usage, cost }, null, 2) + '\n');
          return 0;
        }
        io.out(
          [
            `Model:        ${argument}${match.key !== argument ? ` (priced as ${match.key})` : ''}`,
            `Input:        ${formatUSD(cost.input)}`,
            `Cached input: ${formatUSD(cost.cachedInput)}`,
            `Cache write:  ${formatUSD(cost.cacheWrite)}`,
            `Output:       ${formatUSD(cost.output)}`,
            `Total:        ${formatUSD(cost.total)}`,
            '',
          ].join('\n'),
        );
        return 0;
      }

      case 'models': {
        const entries = new Pricing().list().filter((e) => !values.provider || e.price.provider === values.provider);
        if (values.json) {
          io.out(JSON.stringify(Object.fromEntries(entries.map((e) => [e.model, e.price])), null, 2) + '\n');
          return 0;
        }
        const usd = (value: number | undefined) => (value === undefined ? '-' : `$${value}`);
        const rows = entries.map(({ model, price }) => {
          const p = effectivePrices(price, { inputTokens: 0, outputTokens: 0 });
          return [String(price.provider ?? ''), model, usd(p.input), usd(p.cachedInput), usd(p.output), price.note ?? ''];
        });
        const headers = ['provider', 'model', 'input', 'cached', 'output', 'note'];
        const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
        const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i]!)).join('  ').trimEnd();
        io.out(
          [
            `Prices in USD per 1M tokens, checked ${PRICING_LAST_UPDATED}.`,
            '',
            line(headers),
            line(widths.map((w) => '-'.repeat(w))),
            ...rows.map(line),
            '',
          ].join('\n'),
        );
        return 0;
      }

      default:
        throw new UsageError(`unknown command "${command}"`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    io.err(`llm-tracker: ${message}\n`);
    if (error instanceof UsageError || (error as { code?: string })?.code?.startsWith('ERR_PARSE_ARGS')) {
      io.err('Run "llm-tracker --help" for usage.\n');
      return 2;
    }
    return 1;
  }
}
