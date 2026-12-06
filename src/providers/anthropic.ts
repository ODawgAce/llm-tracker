import type { TokenUsage } from '../types.js';
import {
  type Recorder,
  elapsed,
  instrumentAsyncIterable,
  mergeDefined,
  now,
  num,
  observeResult,
  patchMethod,
  unpatchMethod,
} from './shared.js';

/**
 * Converts Anthropic usage. Anthropic reports `input_tokens` without cache reads and writes, so they
 * are added back to get the total number of input tokens.
 */
export function normalizeAnthropicUsage(usage: any): TokenUsage {
  const cacheRead = num(usage?.cache_read_input_tokens);
  const cacheWrite = num(usage?.cache_creation_input_tokens);
  return {
    inputTokens: num(usage?.input_tokens) + cacheRead + cacheWrite,
    outputTokens: num(usage?.output_tokens),
    cachedInputTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
    cacheWrite1hTokens: num(usage?.cache_creation?.ephemeral_1h_input_tokens),
  };
}

function targets(client: any): Array<[target: any, operation: string]> {
  return [
    [client?.messages, 'messages.create'],
    [client?.beta?.messages, 'beta.messages.create'],
  ];
}

/**
 * Instruments an `@anthropic-ai/sdk` client in place. `messages.stream()` and the tool runner call
 * `messages.create()` internally, so they are tracked too.
 */
export function instrumentAnthropic(client: any, recorder: Recorder): number {
  let patched = 0;
  for (const [target, operation] of targets(client)) {
    if (patchMethod(target, 'create', (call) => messagesWrapper(call, operation, recorder))) patched++;
  }
  return patched;
}

export function uninstrumentAnthropic(client: any): void {
  for (const [target] of targets(client)) unpatchMethod(target, 'create');
}

function messagesWrapper(call: (args: unknown[]) => unknown, operation: string, recorder: Recorder) {
  return function trackedCreate(...args: unknown[]) {
    const params = (args[0] ?? {}) as Record<string, any>;
    const isStream = params.stream === true;
    const record = recorder.begin();
    const start = now();

    return observeResult(
      call(args),
      (value) => {
        if (!isStream) {
          if (value?.usage) {
            record({
              provider: 'anthropic',
              model: value.model ?? params.model,
              operation,
              usage: normalizeAnthropicUsage(value.usage),
              durationMs: elapsed(start),
              stream: false,
              requestId: value.id,
            });
          }
          return;
        }
        // message_start carries input usage; each message_delta carries cumulative output usage.
        const usage: Record<string, unknown> = {};
        let seen = false;
        let model: string = params.model;
        let requestId: string | undefined;
        instrumentAsyncIterable(
          value,
          {
            onItem(event) {
              if (event?.type === 'message_start' && event.message) {
                model = event.message.model ?? model;
                requestId = event.message.id;
                mergeDefined(usage, event.message.usage);
                seen = true;
              } else if (event?.type === 'message_delta' && event.usage) {
                mergeDefined(usage, event.usage);
                seen = true;
              }
            },
            onEnd() {
              if (!seen) return;
              record({
                provider: 'anthropic',
                model,
                operation,
                usage: normalizeAnthropicUsage(usage),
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
