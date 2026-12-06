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

function csvCell(value: unknown): string {
  if (value === undefined || value === null) return '';
  const text = typeof value === 'string' ? value : String(value);
  return /[",\r\n]/.test(text) || /^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function csvRow(r: UsageRecord): string {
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
  return CSV_COLUMNS.map((column) => csvCell(values[column])).join(',');
}

/** Records as CSV (RFC 4180, comma separated, header row, CRLF line endings). */
export function toCSV(records: readonly UsageRecord[]): string {
  return [CSV_COLUMNS.join(','), ...records.map(csvRow)].join('\r\n') + '\r\n';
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
