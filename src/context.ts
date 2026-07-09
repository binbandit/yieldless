import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Request-scoped async context store.
 *
 * ## AI Usage
 * Use context for cross-cutting values such as request IDs, auth principals, or
 * tracing spans. Do not use it as a general dependency injection container; use
 * explicit function arguments or `inject()` for dependencies.
 *
 * @category models
 * @since 0.2.0
 */
export interface YieldlessContext<T> {
  /** Runs a function with `value` available to async descendants. */
  run<Return>(value: T, fn: () => Return): Return;
  /** Reads the current context value, if one is active. */
  get(): T | undefined;
  /** Reads the current value or throws with a helpful message. */
  expect(message?: string): T;
  /** Captures the current context and re-enters it when the function runs. */
  bind<Args extends unknown[], Return>(
    fn: (...args: Args) => Return,
  ): (...args: Args) => Return;
}

/**
 * Minimal tracing span interface used by {@link withSpan}.
 *
 * @category models
 * @since 0.2.0
 */
export interface SpanLike {
  end(): void;
  recordException?(error: unknown): void;
}

/**
 * Minimal tracer interface compatible with OpenTelemetry-style tracers.
 *
 * @category models
 * @since 0.2.0
 */
export interface TracerLike<Span extends SpanLike = SpanLike> {
  startActiveSpan<Return>(
    name: string,
    fn: (span: Span) => Return,
  ): Return;
}

class AsyncContextStore<T> implements YieldlessContext<T> {
  #storage: AsyncLocalStorage<T>;

  constructor() {
    this.#storage = new AsyncLocalStorage<T>();
  }

  run<Return>(value: T, fn: () => Return): Return {
    return this.#storage.run(value, fn);
  }

  get(): T | undefined {
    return this.#storage.getStore();
  }

  expect(message = "No context value is available for the current execution."): T {
    const value = this.get();

    if (value === undefined) {
      throw new Error(message);
    }

    return value;
  }

  bind<Args extends unknown[], Return>(
    fn: (...args: Args) => Return,
  ): (...args: Args) => Return {
    const value = this.get();

    return (...args: Args): Return => {
      if (value === undefined) {
        return fn(...args);
      }

      return this.run(value, (): Return => fn(...args));
    };
  }
}

/**
 * Creates a small async context store backed by Node's AsyncLocalStorage.
 *
 * ## AI Usage
 * Create context objects once at module scope, then call `.run()` at request or
 * job boundaries. Avoid creating a new context store inside every request.
 *
 * @example
 * ```ts
 * import { createContext } from "yieldless/context";
 *
 * const requestContext = createContext<{ requestId: string }>();
 *
 * requestContext.run({ requestId: "req_1" }, () => {
 *   requestContext.expect().requestId;
 * });
 * ```
 *
 * @category constructors
 * @since 0.2.0
 */
export function createContext<T>(): YieldlessContext<T> {
  return new AsyncContextStore<T>();
}

/**
 * Alias for a context that carries the current tracing span.
 *
 * @category constructors
 * @since 0.2.0
 */
export function createTraceContext<Span>(): YieldlessContext<Span> {
  return createContext<Span>();
}

/**
 * Starts an active span, publishes it into async context, and ends it when the
 * callback settles.
 *
 * ## Details
 * If the callback throws, the error is recorded on the span when
 * `recordException` is available, then rethrown. The span is always ended.
 *
 * ## AI Usage
 * Put `withSpan()` around the smallest useful operation. Do not swallow errors
 * inside the callback unless the span should represent a successful recovery.
 *
 * @category tracing
 * @since 0.2.0
 */
export async function withSpan<Span extends SpanLike, Return>(
  tracer: TracerLike<Span>,
  context: YieldlessContext<Span>,
  name: string,
  fn: (span: Span) => PromiseLike<Return> | Return,
): Promise<Return> {
  return await tracer.startActiveSpan(
    name,
    async (span: Span): Promise<Return> =>
      await context.run(span, async (): Promise<Return> => {
        try {
          return await fn(span);
        } catch (error: unknown) {
          span.recordException?.(error);
          throw error;
        } finally {
          span.end();
        }
      }),
  );
}
