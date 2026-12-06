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

/**
 * Converts Gemini `usageMetadata`. Thinking tokens are billed as output but reported separately from
 * `candidatesTokenCount`, so they are added to the output.
 */
export function normalizeGeminiUsage(usage: any): TokenUsage {
  const thoughts = num(usage?.thoughtsTokenCount);
  return {
    inputTokens: num(usage?.promptTokenCount) + num(usage?.toolUsePromptTokenCount),
    outputTokens: num(usage?.candidatesTokenCount) + thoughts,
    cachedInputTokens: num(usage?.cachedContentTokenCount),
    reasoningTokens: thoughts,
  };
}

/**
 * Instruments a `@google/genai` client (`new GoogleGenAI(...)`) in place. Chats created with
 * `ai.chats.create()` call `ai.models` internally, so they are tracked too.
 */
export function instrumentGemini(client: any, recorder: Recorder): number {
  const models = client?.models;
  let patched = 0;
  if (patchMethod(models, 'generateContent', (call) => generateWrapper(call, false, recorder))) patched++;
  if (patchMethod(models, 'generateContentStream', (call) => generateWrapper(call, true, recorder))) patched++;
  return patched;
}

export function uninstrumentGemini(client: any): void {
  unpatchMethod(client?.models, 'generateContent');
  unpatchMethod(client?.models, 'generateContentStream');
}

function generateWrapper(call: (args: unknown[]) => unknown, isStream: boolean, recorder: Recorder) {
  const operation = isStream ? 'models.generateContentStream' : 'models.generateContent';
  return function trackedGenerate(...args: unknown[]) {
    const params = (args[0] ?? {}) as Record<string, any>;
    const record = recorder.begin();
    const start = now();

    return observeResult(
      call(args),
      (value) => {
        if (!isStream) {
          if (value?.usageMetadata) {
            record({
              provider: 'google',
              model: value.modelVersion ?? params.model,
              operation,
              usage: normalizeGeminiUsage(value.usageMetadata),
              durationMs: elapsed(start),
              stream: false,
              requestId: value.responseId,
            });
          }
          return;
        }
        // Every chunk carries the usage so far; the last one is the total.
        let usage: unknown;
        let model: string = params.model;
        let requestId: string | undefined;
        instrumentAsyncIterable(
          value,
          {
            onItem(chunk) {
              if (chunk?.usageMetadata) usage = chunk.usageMetadata;
              if (chunk?.modelVersion) model = chunk.modelVersion;
              requestId ??= chunk?.responseId;
            },
            onEnd() {
              if (!usage) return;
              record({
                provider: 'google',
                model,
                operation,
                usage: normalizeGeminiUsage(usage),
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
