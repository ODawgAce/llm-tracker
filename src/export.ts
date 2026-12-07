import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { UsageRecord } from './types.js';

/** Columns of the CSV export, in order. Tags are exported as one JSON-encoded column. */
export const CSV_COLUMNS = [
  'id',
  'timestamp',
  'provider',
  'model',
  'operation',
  'inputTokens',
  'cachedInputTokens',
  'cacheWriteTokens',
  'outputTokens',
  'reasoningTokens',
  'totalTokens',
  'cost',
  'inputCost',
  'cachedInputCost',
  'cacheWriteCost',
  'outputCost',
  'durationMs',
  'stream',
  'requestId',
  'tags',
] as const;

export interface CsvOptions {
  /** Field separator. Default `,`. */
  delimiter?: string;
  /** Decimal separator of numbers. Default `.`. */
  decimalSeparator?: '.' | ',';
  /** Start the file with a UTF-8 byte order mark, so Excel reads non-ASCII text correctly. Default `false`. */
  bom?: boolean;
}

/**
 * CSV settings for Excel with Polish (and most other European) regional settings:
 * semicolon separated, decimal comma, UTF-8 BOM.
 */
export const EXCEL_CSV: Readonly<Required<CsvOptions>> = Object.freeze({ delimiter: ';', decimalSeparator: ',', bom: true });

/** Plain decimal notation (no exponent), up to 10 decimal places. */
function formatNumber(value: number, decimalSeparator: '.' | ','): string {
  let text = String(value);
  if (/e/i.test(text)) text = value.toFixed(10).replace(/\.?0+$/, '');
  return decimalSeparator === ',' ? text.replace('.', ',') : text;
}

function csvCell(value: unknown, options: Required<CsvOptions>): string {
  if (value === undefined || value === null) return '';
  const text = typeof value === 'number' ? formatNumber(value, options.decimalSeparator) : String(value);
  const needsQuotes =
    text.includes('"') || text.includes(options.delimiter) || /[\r\n]/.test(text) || /^\s|\s$/.test(text);
  return needsQuotes ? `"${text.replace(/"/g, '""')}"` : text;
}

function csvRow(r: UsageRecord, options: Required<CsvOptions>): string {
  const values: Record<(typeof CSV_COLUMNS)[number], unknown> = {
    id: r.id,
    timestamp: r.timestamp,
    provider: r.provider,
    model: r.model,
    operation: r.operation,
    inputTokens: r.inputTokens,
    cachedInputTokens: r.cachedInputTokens,
    cacheWriteTokens: r.cacheWriteTokens,
    outputTokens: r.outputTokens,
    reasoningTokens: r.reasoningTokens,
    totalTokens: r.totalTokens,
    cost: r.cost,
    inputCost: r.costBreakdown?.input,
    cachedInputCost: r.costBreakdown?.cachedInput,
    cacheWriteCost: r.costBreakdown?.cacheWrite,
    outputCost: r.costBreakdown?.output,
    durationMs: r.durationMs,
    stream: r.stream,
    requestId: r.requestId,
    tags: r.tags && Object.keys(r.tags).length > 0 ? JSON.stringify(r.tags) : '',
  };
  return CSV_COLUMNS.map((column) => csvCell(values[column], options)).join(options.delimiter);
}

/**
 * Records as CSV (RFC 4180: header row, CRLF line endings; comma separated by default).
 * Pass `EXCEL_CSV` for a file that opens directly in Excel with Polish regional settings.
 */
export function toCSV(records: readonly UsageRecord[], options: CsvOptions = {}): string {
  const resolved: Required<CsvOptions> = {
    delimiter: options.delimiter ?? ',',
    decimalSeparator: options.decimalSeparator ?? '.',
    bom: options.bom ?? false,
  };
  if (!resolved.delimiter || /["\r\n]/.test(resolved.delimiter)) {
    throw new TypeError('llm-tracker: the CSV delimiter must be a non-empty string without quotes or line breaks.');
  }
  if (resolved.delimiter === resolved.decimalSeparator) {
    throw new TypeError('llm-tracker: the CSV delimiter and the decimal separator must differ.');
  }
  const lines = [CSV_COLUMNS.join(resolved.delimiter), ...records.map((r) => csvRow(r, resolved))];
  return (resolved.bom ? '﻿' : '') + lines.join('\r\n') + '\r\n';
}

/** Records as a pretty-printed JSON array. */
export function toJSON(records: readonly UsageRecord[]): string {
  return JSON.stringify(records, null, 2) + '\n';
}

/** Writes text to a file, creating missing directories. */
export function writeTextFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, 'utf8');
}
