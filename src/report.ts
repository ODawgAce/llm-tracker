import type { GroupBy, RecordFilter, SummaryOptions, UsageGroup, UsageRecord, UsageSummary, UsageTotals } from './types.js';

function toTime(value: Date | string): number {
  return value instanceof Date ? value.getTime() : Date.parse(value);
}

/** Records matching a filter. */
export function filterRecords(records: readonly UsageRecord[], filter: RecordFilter = {}): UsageRecord[] {
  // Everything that does not depend on the record is prepared once, not once per record.
  const since = filter.since !== undefined ? toTime(filter.since) : undefined;
  const until = filter.until !== undefined ? toTime(filter.until) : undefined;
  const byTime = since !== undefined || until !== undefined;
  const tags = filter.tags ? Object.entries(filter.tags) : [];
  const { provider, model } = filter;
  return records.filter((r) => {
    if (byTime) {
      const time = Date.parse(r.timestamp);
      if (since !== undefined && time < since) return false;
      if (until !== undefined && time > until) return false;
    }
    if (provider !== undefined && r.provider !== provider) return false;
    if (typeof model === 'string' && r.model !== model) return false;
    if (typeof model === 'function' && !model(r.model)) return false;
    for (const [key, value] of tags) if (r.tags?.[key] !== value) return false;
    return true;
  });
}

function emptyTotals(): UsageTotals {
  return {
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedInputTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    cost: 0,
    unpricedRequests: 0,
  };
}

function add(totals: UsageTotals, r: UsageRecord): void {
  totals.requests += 1;
  totals.inputTokens += r.inputTokens || 0;
  totals.outputTokens += r.outputTokens || 0;
  totals.cachedInputTokens += r.cachedInputTokens || 0;
  totals.cacheWriteTokens += r.cacheWriteTokens || 0;
  totals.reasoningTokens += r.reasoningTokens || 0;
  totals.totalTokens += r.totalTokens || 0;
  if (r.cost === null || r.cost === undefined) totals.unpricedRequests += 1;
  else totals.cost += r.cost;
}

function roundCost<T extends UsageTotals>(totals: T): T {
  totals.cost = Math.round(totals.cost * 1e10) / 1e10;
  return totals;
}

function groupKey(r: UsageRecord, groupBy: GroupBy): string {
  switch (groupBy) {
    case 'model':
      return r.model;
    case 'provider':
      return String(r.provider);
    case 'operation':
      return r.operation ?? '(none)';
    case 'day':
      return r.timestamp.slice(0, 10);
    case 'month':
      return r.timestamp.slice(0, 7);
    default:
      return r.tags?.[groupBy.slice('tag:'.length)] ?? '(none)';
  }
}

/** Totals of the matching records, optionally split into groups. */
export function summarize(records: readonly UsageRecord[], options: SummaryOptions = {}): UsageSummary {
  const matching = filterRecords(records, options);
  const totals = emptyTotals();
  const groups = new Map<string, UsageGroup>();
  let from: string | undefined;
  let to: string | undefined;

  for (const r of matching) {
    add(totals, r);
    if (!from || r.timestamp < from) from = r.timestamp;
    if (!to || r.timestamp > to) to = r.timestamp;
    if (options.groupBy) {
      const key = groupKey(r, options.groupBy);
      let group = groups.get(key);
      if (!group) groups.set(key, (group = { key, ...emptyTotals() }));
      add(group, r);
    }
  }

  const sorted = [...groups.values()].map(roundCost);
  if (options.groupBy === 'day' || options.groupBy === 'month') sorted.sort((a, b) => a.key.localeCompare(b.key));
  else sorted.sort((a, b) => b.cost - a.cost || b.requests - a.requests || a.key.localeCompare(b.key));

  return {
    ...roundCost(totals),
    ...(from ? { from, to } : {}),
    ...(options.groupBy ? { groupBy: options.groupBy } : {}),
    groups: sorted,
  };
}

/** Formats a USD amount with enough decimals for tiny per-request costs. */
export function formatUSD(value: number): string {
  const abs = Math.abs(value);
  const decimals = abs === 0 || abs >= 1 ? 2 : abs >= 0.01 ? 4 : 6;
  return `$${value.toFixed(decimals)}`;
}

function formatInt(value: number): string {
  return value.toLocaleString('en-US');
}

function table(headers: string[], rows: string[][], rightAligned: boolean[]): string {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((row) => row[i]!.length)));
  const line = (cells: string[]) =>
    cells.map((cell, i) => (rightAligned[i] ? cell.padStart(widths[i]!) : cell.padEnd(widths[i]!))).join('  ').trimEnd();
  return [line(headers), widths.map((w) => '-'.repeat(w)).join('  '), ...rows.map(line)].join('\n');
}

/** Human-readable report of a summary: a header with totals and, when grouped, a table. */
export function formatReport(summary: UsageSummary): string {
  const lines: string[] = [];
  lines.push('LLM usage report');
  if (summary.from) lines.push(`Period:   ${summary.from} → ${summary.to}`);
  lines.push(`Requests: ${formatInt(summary.requests)}`);
  lines.push(
    `Tokens:   ${formatInt(summary.inputTokens)} in (${formatInt(summary.cachedInputTokens)} cached) / ` +
      `${formatInt(summary.outputTokens)} out (${formatInt(summary.reasoningTokens)} reasoning)`,
  );
  lines.push(`Cost:     ${formatUSD(summary.cost)}`);
  if (summary.unpricedRequests > 0) {
    lines.push(`Warning:  ${summary.unpricedRequests} request(s) used a model with no known price; their cost is not included.`);
  }

  if (summary.groupBy && summary.groups.length > 0) {
    lines.push('');
    const headers = [summary.groupBy, 'requests', 'input', 'cached', 'output', 'cost', 'share'];
    const rows = summary.groups.map((g) => [
      g.key,
      formatInt(g.requests),
      formatInt(g.inputTokens),
      formatInt(g.cachedInputTokens),
      formatInt(g.outputTokens),
      formatUSD(g.cost) + (g.unpricedRequests ? '*' : ''),
      summary.cost > 0 ? `${((g.cost / summary.cost) * 100).toFixed(1)}%` : '-',
    ]);
    lines.push(table(headers, rows, [false, true, true, true, true, true, true]));
    if (summary.groups.some((g) => g.unpricedRequests)) lines.push('* includes requests with no known price');
  }
  return lines.join('\n');
}
