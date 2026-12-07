import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { type CsvOptions, toCSV, toJSON, writeTextFile } from './export.js';
import { Pricing, costFromPrice } from './pricing.js';
import { instrumentAnthropic, uninstrumentAnthropic } from './providers/anthropic.js';
import { instrumentGemini, uninstrumentGemini } from './providers/google.js';
import { type OpenAIWrapOptions, instrumentOpenAI, uninstrumentOpenAI } from './providers/openai.js';
import type { ObservedCall, Recorder } from './providers/shared.js';
import { filterRecords, formatReport, formatUSD, summarize } from './report.js';
import { JsonlFileStorage, MemoryStorage, type UsageStorage } from './storage.js';
import type {
  PricingTable,
  RecordFilter,
  SummaryOptions,
  TrackInput,
  UsageRecord,
  UsageSummary,
  WrapOptions,
} from './types.js';

export interface LLMTrackerOptions {
  /** Where records are kept. Default: in memory, or a JSON Lines file when `logFile` is set. */
  storage?: UsageStorage;
  /** Shortcut for `storage: new JsonlFileStorage(logFile)`. */
  logFile?: string;
  /** Price list: a `Pricing` instance, or entries that extend / override the built-in list. */
  pricing?: Pricing | PricingTable;
  /** Tags added to every record. */
  tags?: Record<string, string>;
  /**
   * Log every record: `true` prints one line per request with `console.log`; a function receives
   * the record and the formatted line.
   */
  log?: boolean | ((record: UsageRecord, line: string) => void);
  /** Warn (once per model) when a model has no known price. Default `true`. */
  warnOnUnknownModel?: boolean;
}

export interface ExportOptions extends RecordFilter {
  /** Also write the export to this file. */
  path?: string;
}

interface TrackerEvents {
  /** A request was recorded. */
  record: [record: UsageRecord];
  /** A recoverable problem: an unknown model, or an internal error of the instrumentation. */
  warning: [warning: Error];
}

/**
 * Counts tokens and costs of LLM API requests.
 *
 * @example
 * const tracker = new LLMTracker({ logFile: 'llm-usage.jsonl' });
 * const openai = tracker.wrapOpenAI(new OpenAI());
 * await openai.chat.completions.create({ model: 'gpt-5.4-mini', messages });
 * console.log(tracker.report({ groupBy: 'model' }));
 */
export class LLMTracker extends EventEmitter<TrackerEvents> {
  readonly pricing: Pricing;
  readonly storage: UsageStorage;
  private readonly defaultTags: Record<string, string>;
  private readonly context = new AsyncLocalStorage<Record<string, string>>();
  private readonly unknownModels = new Set<string>();

  constructor(private readonly options: LLMTrackerOptions = {}) {
    super();
    this.pricing = options.pricing instanceof Pricing ? options.pricing : new Pricing(options.pricing ?? {});
    this.storage = options.storage ?? (options.logFile ? new JsonlFileStorage(options.logFile) : new MemoryStorage());
    this.defaultTags = { ...options.tags };
  }

  /**
   * Records a request manually, e.g. for a provider without a built-in integration.
   * @returns the stored record, including its cost.
   */
  track(input: TrackInput): UsageRecord {
    return this.store(input, this.contextTags());
  }

  /**
   * Instruments an `openai` client in place and returns it. Tracks `chat.completions.create`,
   * `responses.create`, `completions.create` and `embeddings.create` (streamed or not), and the SDK
   * helpers built on them (`.stream()`, `.parse()`, `runTools()`).
   */
  wrapOpenAI<T extends object>(client: T, options: WrapOptions & OpenAIWrapOptions = {}): T {
    if (instrumentOpenAI(client, this.recorder(options.tags), options) === 0) {
      throw new TypeError('llm-tracker: wrapOpenAI() expects an OpenAI client (new OpenAI()).');
    }
    return client;
  }

  /**
   * Instruments an `@anthropic-ai/sdk` client in place and returns it. Tracks `messages.create`
   * and `beta.messages.create` (streamed or not), and so also `messages.stream()` and the tool runner.
   */
  wrapAnthropic<T extends object>(client: T, options: WrapOptions = {}): T {
    if (instrumentAnthropic(client, this.recorder(options.tags)) === 0) {
      throw new TypeError('llm-tracker: wrapAnthropic() expects an Anthropic client (new Anthropic()).');
    }
    return client;
  }

  /**
   * Instruments a `@google/genai` client in place and returns it. Tracks `models.generateContent`
   * and `models.generateContentStream`, and so also chats created with `chats.create()`.
   */
  wrapGemini<T extends object>(client: T, options: WrapOptions = {}): T {
    if (instrumentGemini(client, this.recorder(options.tags)) === 0) {
      throw new TypeError('llm-tracker: wrapGemini() expects a Google Gen AI client (new GoogleGenAI()).');
    }
    return client;
  }

  /** Removes the instrumentation added by any `wrap*()` method. */
  unwrap<T extends object>(client: T): T {
    uninstrumentOpenAI(client);
    uninstrumentAnthropic(client);
    uninstrumentGemini(client);
    return client;
  }

  /**
   * Runs `fn` with extra tags; every request started inside it (also in nested async calls) gets them.
   *
   * @example
   * await tracker.withTags({ feature: 'summary', user: id }, () => summarize(text));
   */
  withTags<R>(tags: Record<string, string>, fn: () => R): R {
    return this.context.run({ ...this.context.getStore(), ...tags }, fn);
  }

  /** Stored records, optionally filtered. */
  getRecords(filter: RecordFilter = {}): UsageRecord[] {
    return filterRecords(this.storage.all(), filter);
  }

  /** Totals of the stored records, optionally filtered and grouped. */
  summary(options: SummaryOptions = {}): UsageSummary {
    return summarize(this.storage.all(), options);
  }

  /** Human-readable report (see `summary()` for the options). */
  report(options: SummaryOptions = {}): string {
    return formatReport(this.summary(options));
  }

  /** Total cost in USD of all stored records with a known price. */
  get totalCost(): number {
    return this.summary().cost;
  }

  /** Stored records as a JSON array; also written to `options.path` when given. */
  exportJSON(options: ExportOptions = {}): string {
    const { path, ...filter } = options;
    const json = toJSON(this.getRecords(filter));
    if (path) writeTextFile(path, json);
    return json;
  }

  /**
   * Stored records as CSV; also written to `options.path` when given.
   * `delimiter`, `decimalSeparator` and `bom` set the format (spread `EXCEL_CSV` for Polish Excel).
   */
  exportCSV(options: ExportOptions & CsvOptions = {}): string {
    const { path, delimiter, decimalSeparator, bom, ...filter } = options;
    const csv = toCSV(this.getRecords(filter), { delimiter, decimalSeparator, bom });
    if (path) writeTextFile(path, csv);
    return csv;
  }

  /** Deletes all stored records (for a JSON Lines log, empties the file). */
  clear(): void {
    this.storage.clear();
  }

  private contextTags(): Record<string, string> {
    return this.context.getStore() ?? {};
  }

  private recorder(wrapTags: Record<string, string> = {}): Recorder {
    return {
      begin: () => {
        // Captured when the request starts: a stream may finish outside the caller's withTags().
        const tags = { ...wrapTags, ...this.contextTags() };
        return (call: ObservedCall) => {
          try {
            this.store(
              {
                ...call.usage,
                model: call.model,
                provider: call.provider,
                operation: call.operation,
                durationMs: call.durationMs,
                stream: call.stream,
                requestId: call.requestId,
              },
              tags,
            );
          } catch (error) {
            this.warn(error);
          }
        };
      },
      error: (error) => this.warn(error),
    };
  }

  private store(input: TrackInput, tags: Record<string, string>): UsageRecord {
    if (!input || typeof input.model !== 'string' || !input.model) {
      throw new TypeError('llm-tracker: track() needs a model name.');
    }
    const at = input.timestamp ? new Date(input.timestamp) : new Date();
    const usage = {
      inputTokens: nonNegative(input.inputTokens),
      outputTokens: nonNegative(input.outputTokens),
      cachedInputTokens: nonNegative(input.cachedInputTokens),
      cacheWriteTokens: nonNegative(input.cacheWriteTokens),
      cacheWrite1hTokens: nonNegative(input.cacheWrite1hTokens),
      reasoningTokens: nonNegative(input.reasoningTokens),
    };
    const match = this.pricing.find(input.model);
    const breakdown = match ? costFromPrice(match.price, usage, at) : null;

    const record: UsageRecord = {
      id: randomUUID(),
      timestamp: at.toISOString(),
      provider: input.provider ?? match?.price.provider ?? 'unknown',
      model: input.model,
      ...(input.operation ? { operation: input.operation } : {}),
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cachedInputTokens: usage.cachedInputTokens,
      cacheWriteTokens: usage.cacheWriteTokens,
      reasoningTokens: usage.reasoningTokens,
      totalTokens: usage.inputTokens + usage.outputTokens,
      cost: breakdown ? breakdown.total : null,
      ...(breakdown ? { costBreakdown: breakdown } : {}),
      ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
      ...(input.stream !== undefined ? { stream: input.stream } : {}),
      ...(input.requestId ? { requestId: input.requestId } : {}),
      tags: { ...this.defaultTags, ...tags, ...input.tags },
    };

    if (!match && this.options.warnOnUnknownModel !== false && !this.unknownModels.has(input.model)) {
      this.unknownModels.add(input.model);
      this.warn(
        new Error(
          `llm-tracker: no price for model "${input.model}"; its cost is recorded as null. ` +
            'Add it with the `pricing` option.',
        ),
      );
    }

    this.storage.append(record);
    this.log(record);
    this.emit('record', record);
    return record;
  }

  private log(record: UsageRecord): void {
    const { log } = this.options;
    if (!log) return;
    const line =
      `[llm-tracker] ${record.provider} ${record.model}` +
      ` · ${record.inputTokens.toLocaleString('en-US')} in / ${record.outputTokens.toLocaleString('en-US')} out` +
      ` · ${record.cost === null ? 'unknown cost' : formatUSD(record.cost)}` +
      (record.durationMs !== undefined ? ` · ${record.durationMs} ms` : '');
    if (typeof log === 'function') log(record, line);
    else console.log(line);
  }

  private warn(error: unknown): void {
    const warning = error instanceof Error ? error : new Error(String(error));
    if (this.listenerCount('warning') > 0) this.emit('warning', warning);
    else console.warn(warning.message);
  }
}

function nonNegative(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}
