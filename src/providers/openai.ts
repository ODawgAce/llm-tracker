import type { TokenUsage } from '../types.js';
import {
  type Recorder,
  elapsed,
  instrumentAsyncIterable,
  now,
  num,
  observeResult,
  patchMethod,
  unpatchMethod,
} from './shared.js';

export interface OpenAIWrapOptions {
  /**
   * OpenAI sends usage of a streamed Chat Completion only when `stream_options.include_usage` is set.
   * When the caller does not set it, the tracker sets it and hides the extra usage-only chunk, so the
   * caller sees the same chunks as without the tracker. Set to `false` to leave requests untouched
   * (streamed chat completions are then not tracked). Default `true`.
   */
  injectStreamUsage?: boolean;
}

/** Converts OpenAI usage (Chat Completions, Responses or Embeddings shape). */
export function normalizeOpenAIUsage(usage: any): TokenUsage {
  return {
    inputTokens: num(usage?.prompt_tokens ?? usage?.input_tokens),
    outputTokens: num(usage?.completion_tokens ?? usage?.output_tokens),
    cachedInputTokens: num(usage?.prompt_tokens_details?.cached_tokens ?? usage?.input_tokens_details?.cached_tokens),
    reasoningTokens: num(
      usage?.completion_tokens_details?.reasoning_tokens ?? usage?.output_tokens_details?.reasoning_tokens,
    ),
  };
}

const PATCHED_METHODS: Array<[path: string[], method: string]> = [
  [['chat', 'completions'], 'create'],
  [['completions'], 'create'],
  [['responses'], 'create'],
  [['embeddings'], 'create'],
];

function resolve(client: any, path: string[]): any {
  return path.reduce((object, key) => object?.[key], client);
}

/** Instruments an `openai` client in place. */
export function instrumentOpenAI(client: any, recorder: Recorder, options: OpenAIWrapOptions = {}): number {
  let patched = 0;
  const chat = resolve(client, ['chat', 'completions']);
  if (patchMethod(chat, 'create', (call) => completionsWrapper(call, 'chat.completions.create', recorder, options))) patched++;
  const legacy = resolve(client, ['completions']);
  if (patchMethod(legacy, 'create', (call) => completionsWrapper(call, 'completions.create', recorder, options))) patched++;
  if (patchMethod(resolve(client, ['responses']), 'create', (call) => responsesWrapper(call, recorder))) patched++;
  if (patchMethod(resolve(client, ['embeddings']), 'create', (call) => embeddingsWrapper(call, recorder))) patched++;
  return patched;
}

export function uninstrumentOpenAI(client: any): void {
  for (const [path, method] of PATCHED_METHODS) unpatchMethod(resolve(client, path), method);
}

function completionsWrapper(
  call: (args: unknown[]) => unknown,
  operation: string,
  recorder: Recorder,
  options: OpenAIWrapOptions,
) {
  return function trackedCreate(...args: unknown[]) {
    const params = (args[0] ?? {}) as Record<string, any>;
    const isStream = params.stream === true;
    let injected = false;
    if (isStream && options.injectStreamUsage !== false && params.stream_options?.include_usage === undefined) {
      args = [{ ...params, stream_options: { ...params.stream_options, include_usage: true } }, ...args.slice(1)];
      injected = true;
    }
    const record = recorder.begin();
    const start = now();
    const result = call(args);

    return observeResult(
      result,
      (value) => {
        if (!isStream) {
          if (value?.usage) {
            record({
              provider: 'openai',
              model: value.model ?? params.model,
              operation,
              usage: normalizeOpenAIUsage(value.usage),
              durationMs: elapsed(start),
              stream: false,
              requestId: value.id,
            });
          }
          return;
        }
        let usage: unknown;
        let model: string = params.model;
        let requestId: string | undefined;
        instrumentAsyncIterable(
          value,
          {
            onItem(chunk) {
              if (chunk?.model) model = chunk.model;
              requestId ??= chunk?.id;
              if (!chunk?.usage) return false;
              usage = chunk.usage;
              // The usage-only chunk exists only because the tracker asked for it: hide it.
              return injected && Array.isArray(chunk.choices) && chunk.choices.length === 0;
            },
            onEnd() {
              if (!usage) return;
              record({
                provider: 'openai',
                model,
                operation,
                usage: normalizeOpenAIUsage(usage),
                durationMs: elapsed(start),
                stream: true,
                requestId,
              });
            },
          },
          recorder,
        );
      },
      recorder,
    );
  };
}

function responsesWrapper(call: (args: unknown[]) => unknown, recorder: Recorder) {
  return function trackedCreate(...args: unknown[]) {
    const params = (args[0] ?? {}) as Record<string, any>;
    const isStream = params.stream === true;
    const record = recorder.begin();
    const start = now();
    const result = call(args);

    return observeResult(
      result,
      (value) => {
        if (!isStream) {
          if (value?.usage) {
            record({
              provider: 'openai',
              model: value.model ?? params.model,
              operation: 'responses.create',
              usage: normalizeOpenAIUsage(value.usage),
              durationMs: elapsed(start),
              stream: false,
              requestId: value.id,
            });
          }
          return;
        }
        let response: any;
        instrumentAsyncIterable(
          value,
          {
            onItem(event) {
              // response.completed / response.incomplete / response.failed carry the final usage.
              if (event?.response?.usage) response = event.response;
            },
            onEnd() {
              if (!response) return;
              record({
                provider: 'openai',
                model: response.model ?? params.model,
                operation: 'responses.create',
                usage: normalizeOpenAIUsage(response.usage),
                durationMs: elapsed(start),
                stream: true,
                requestId: response.id,
              });
            },
          },
          recorder,
        );
      },
      recorder,
    );
  };
}

function embeddingsWrapper(call: (args: unknown[]) => unknown, recorder: Recorder) {
  return function trackedCreate(...args: unknown[]) {
    const params = (args[0] ?? {}) as Record<string, any>;
    const record = recorder.begin();
    const start = now();
    return observeResult(
      call(args),
      (value) => {
        if (!value?.usage) return;
        record({
          provider: 'openai',
          model: value.model ?? params.model,
          operation: 'embeddings.create',
          usage: normalizeOpenAIUsage(value.usage),
          durationMs: elapsed(start),
          stream: false,
        });
      },
      recorder,
    );
  };
}
