import type { Provider, TokenUsage } from '../types.js';

/** What a provider integration observed about one finished request. */
export interface ObservedCall {
  provider: Provider;
  model: string;
  operation: string;
  usage: TokenUsage;
  durationMs: number;
  stream: boolean;
  requestId?: string;
}

/**
 * Bridge between a provider integration and the tracker. `begin()` is called synchronously when a
 * request starts (so per-call context such as `withTags()` is captured) and returns the function that
 * records the request once its usage is known.
 */
export interface Recorder {
  begin(): (call: ObservedCall) => void;
  /** Reports an internal error of the instrumentation. Never thrown into the user's code. */
  error(error: unknown): void;
}

// Shared across copies of the library, so wrapping a client twice never double counts.
const ORIGINAL = Symbol.for('llm-tracker.original');
const WAS_OWN = Symbol.for('llm-tracker.wasOwnProperty');

type AnyFunction = (...args: any[]) => any;
type Patched = AnyFunction & { [ORIGINAL]?: AnyFunction; [WAS_OWN]?: boolean };

/**
 * Replaces `target[name]` with a wrapper. The original method is always called with `target` as `this`.
 * Wrapping an already wrapped method replaces the previous wrapper instead of stacking on top of it.
 * @returns whether the method existed and was patched.
 */
export function patchMethod(
  target: any,
  name: string,
  makeWrapper: (callOriginal: (args: unknown[]) => unknown) => AnyFunction,
): boolean {
  if (!target || (typeof target !== 'object' && typeof target !== 'function')) return false;
  const current = target[name] as Patched | undefined;
  if (typeof current !== 'function') return false;

  const original = current[ORIGINAL] ?? current;
  const wasOwn = current[ORIGINAL] ? current[WAS_OWN]! : Object.prototype.hasOwnProperty.call(target, name);
  const patched: Patched = makeWrapper((args) => original.apply(target, args));
  patched[ORIGINAL] = original;
  patched[WAS_OWN] = wasOwn;
  target[name] = patched;
  return true;
}

/** Undoes `patchMethod()`. */
export function unpatchMethod(target: any, name: string): boolean {
  const current = target?.[name] as Patched | undefined;
  if (typeof current !== 'function' || !current[ORIGINAL]) return false;
  if (current[WAS_OWN]) target[name] = current[ORIGINAL];
  else delete target[name];
  return true;
}

export function isThenable(value: unknown): value is PromiseLike<unknown> {
  return !!value && (typeof value === 'object' || typeof value === 'function') && typeof (value as any).then === 'function';
}

/**
 * Observes the value of a (possibly async) result without replacing it, so SDK-specific promise
 * subclasses (e.g. `APIPromise.withResponse()`) keep working. The observer is registered before the
 * caller's own `await`, so it runs first and can instrument a stream before the caller iterates it.
 */
export function observeResult<T>(result: T, onValue: (value: any) => void, recorder: Recorder): T {
  const run = (value: unknown) => {
    try {
      onValue(value);
    } catch (error) {
      recorder.error(error);
    }
  };
  if (isThenable(result)) {
    // The rejection is the caller's to handle; this branch only prevents an unhandled rejection.
    result.then(run, () => undefined);
  } else {
    run(result);
  }
  return result;
}

export interface StreamHooks {
  /** Called for every item; return `true` to hide the item from the caller. */
  onItem(item: any): boolean | void;
  /** Called once when the stream ends, fails or the caller stops iterating. */
  onEnd(): void;
}

/**
 * Instruments an async iterable in place by replacing its `Symbol.asyncIterator`.
 * @returns whether the value was an async iterable.
 */
export function instrumentAsyncIterable(stream: any, hooks: StreamHooks, recorder: Recorder): boolean {
  if (!stream || typeof stream[Symbol.asyncIterator] !== 'function') return false;
  const originalIterator: () => AsyncIterator<unknown> = stream[Symbol.asyncIterator];
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    try {
      hooks.onEnd();
    } catch (error) {
      recorder.error(error);
    }
  };
  const hide = (item: unknown): boolean => {
    try {
      return hooks.onItem(item) === true;
    } catch (error) {
      recorder.error(error);
      return false;
    }
  };

  Object.defineProperty(stream, Symbol.asyncIterator, {
    configurable: true,
    writable: true,
    value: function instrumentedIterator(): AsyncIterableIterator<unknown> {
      const iterator = originalIterator.call(stream);
      const wrapped: AsyncIterableIterator<unknown> = {
        async next(...args: [] | [unknown]) {
          for (;;) {
            let result: IteratorResult<unknown>;
            try {
              result = await iterator.next(...args);
            } catch (error) {
              end();
              throw error;
            }
            if (result.done) {
              end();
              return result;
            }
            if (!hide(result.value)) return result;
          }
        },
        async return(value?: unknown) {
          end();
          return typeof iterator.return === 'function' ? iterator.return(value) : { done: true, value };
        },
        async throw(error?: unknown) {
          end();
          if (typeof iterator.throw === 'function') return iterator.throw(error);
          throw error;
        },
        [Symbol.asyncIterator]() {
          return wrapped;
        },
      };
      return wrapped;
    },
  });
  return true;
}

export function now(): number {
  return performance.now();
}

export function elapsed(start: number): number {
  return Math.round(performance.now() - start);
}

/** Copies the fields of `source` that are not null/undefined over `target`. */
export function mergeDefined<T extends object>(target: T, source: unknown): T {
  if (source && typeof source === 'object') {
    for (const [key, value] of Object.entries(source)) {
      if (value !== null && value !== undefined) (target as Record<string, unknown>)[key] = value;
    }
  }
  return target;
}

export function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}
