import type { SafeResult } from "yieldless/error";

/**
 * Circuit breaker lifecycle state.
 *
 * @category models
 * @since 0.2.0
 */
export type CircuitBreakerState = "closed" | "half-open" | "open";

/**
 * Options for {@link createCircuitBreaker}.
 *
 * ## AI Usage
 * Use `shouldTrip` to ignore expected domain errors such as validation failures.
 * A circuit breaker should protect dependencies, not hide caller mistakes.
 *
 * @category models
 * @since 0.2.0
 */
export interface CircuitBreakerOptions<E = Error> {
  readonly cooldownMs: number;
  readonly failureThreshold: number;
  readonly shouldTrip?: (error: E) => boolean;
  readonly successThreshold?: number;
  /** Parent signal that aborts every in-flight call through the breaker. */
  readonly signal?: AbortSignal;
  readonly onStateChange?: (
    state: CircuitBreakerState,
    previous: CircuitBreakerState,
  ) => void;
}

/**
 * Tuple-returning operation protected by a circuit breaker.
 *
 * @category models
 * @since 0.2.0
 */
export type CircuitBreakerOperation<Args extends readonly unknown[], Value, E = Error> = (
  signal: AbortSignal,
  ...args: Args
) => PromiseLike<SafeResult<Value, E>> | SafeResult<Value, E>;

/**
 * Callable circuit breaker wrapper.
 *
 * @category models
 * @since 0.2.0
 */
export interface CircuitBreaker<Args extends readonly unknown[], Value, E = Error> {
  (...args: Args): Promise<SafeResult<Value, E | CircuitOpenError>>;
  readonly failureCount: number;
  readonly state: CircuitBreakerState;
  reset(): void;
}

/**
 * Error returned while the breaker is open.
 *
 * @category errors
 * @since 0.2.0
 */
export class CircuitOpenError extends Error {
  constructor(message = "Circuit breaker is open.") {
    super(message);
    this.name = "CircuitOpenError";
  }
}

function createAbortReason(signal: AbortSignal): unknown {
  if ("reason" in signal && signal.reason !== undefined) {
    return signal.reason;
  }

  return new DOMException("This operation was aborted.", "AbortError");
}

function linkAbortSignal(
  signal: AbortSignal | undefined,
  controller: AbortController,
): () => void {
  if (signal === undefined) {
    return (): void => undefined;
  }

  if (signal.aborted) {
    controller.abort(createAbortReason(signal));
    return (): void => undefined;
  }

  const onAbort = (): void => {
    controller.abort(createAbortReason(signal));
  };

  signal.addEventListener("abort", onAbort, { once: true });

  return (): void => {
    signal.removeEventListener("abort", onAbort);
  };
}

function validateOptions<E>(options: CircuitBreakerOptions<E>): void {
  if (!Number.isInteger(options.failureThreshold) || options.failureThreshold < 1) {
    throw new RangeError("failureThreshold must be a positive integer.");
  }

  if (!Number.isFinite(options.cooldownMs) || options.cooldownMs < 0) {
    throw new RangeError("cooldownMs cannot be negative.");
  }

  if (
    options.successThreshold !== undefined &&
    (!Number.isInteger(options.successThreshold) || options.successThreshold < 1)
  ) {
    throw new RangeError("successThreshold must be a positive integer.");
  }
}

/**
 * Creates a circuit breaker around a tuple-returning dependency call.
 *
 * ## Details
 * The breaker opens after `failureThreshold` tripping failures. After the
 * cooldown expires, it moves to `half-open` and allows at most
 * `successThreshold` concurrent probe calls; other callers keep receiving
 * {@link CircuitOpenError} until enough probes succeed. Each call receives an
 * `AbortSignal` linked to the optional parent `signal` option.
 *
 * ## AI Usage
 * Use for flaky downstream systems such as APIs, databases, or subprocesses.
 * Do not put CPU-local pure functions behind a circuit breaker.
 *
 * @example
 * ```ts
 * import { createCircuitBreaker } from "yieldless/breaker";
 * import { ok } from "yieldless/error";
 *
 * const guarded = createCircuitBreaker(
 *   async (_signal, id: string) => ok({ id }),
 *   { failureThreshold: 3, cooldownMs: 1_000 },
 * );
 * ```
 *
 * @category constructors
 * @since 0.2.0
 */
export function createCircuitBreaker<
  Args extends readonly unknown[],
  Value,
  E = Error,
>(
  operation: CircuitBreakerOperation<Args, Value, E>,
  options: CircuitBreakerOptions<E>,
): CircuitBreaker<Args, Value, E> {
  validateOptions(options);

  const shouldTrip = options.shouldTrip ?? (() => true);
  const successThreshold = options.successThreshold ?? 1;
  let state: CircuitBreakerState = "closed";
  let failureCount = 0;
  let halfOpenSuccessCount = 0;
  let halfOpenInFlight = 0;
  let openedAt = 0;

  const setState = (next: CircuitBreakerState): void => {
    if (state === next) {
      return;
    }

    const previous = state;
    state = next;
    options.onStateChange?.(next, previous);
  };

  const open = (): void => {
    openedAt = Date.now();
    halfOpenSuccessCount = 0;
    setState("open");
  };

  const close = (): void => {
    failureCount = 0;
    halfOpenSuccessCount = 0;
    setState("closed");
  };

  const run = async (...args: Args): Promise<SafeResult<Value, E | CircuitOpenError>> => {
    if (state === "open") {
      if (Date.now() - openedAt < options.cooldownMs) {
        return [new CircuitOpenError(), null];
      }

      setState("half-open");
    }

    // Limit concurrent half-open probes so a recovering dependency is not hit
    // by the full backlog of callers at once.
    const isProbe = state === "half-open";

    if (isProbe && halfOpenInFlight >= successThreshold) {
      return [
        new CircuitOpenError("Circuit breaker is half-open and probing."),
        null,
      ];
    }

    if (isProbe) {
      halfOpenInFlight += 1;
    }

    let result: SafeResult<Value, E>;
    const controller = new AbortController();
    const cleanup = linkAbortSignal(options.signal, controller);

    try {
      result = await operation(controller.signal, ...args);
    } catch (error: unknown) {
      result = [error as E, null];
    } finally {
      cleanup();

      if (isProbe) {
        halfOpenInFlight -= 1;
      }
    }

    if (result[0] === null) {
      if (state === "half-open") {
        halfOpenSuccessCount += 1;

        if (halfOpenSuccessCount >= successThreshold) {
          close();
        }
      } else {
        failureCount = 0;
      }

      return [null, result[1] as Value];
    }

    if (shouldTrip(result[0])) {
      failureCount += 1;
      halfOpenSuccessCount = 0;

      if (state === "half-open" || failureCount >= options.failureThreshold) {
        open();
      }
    }

    return [result[0], null];
  };

  Object.defineProperties(run, {
    failureCount: {
      get(): number {
        return failureCount;
      },
    },
    reset: {
      value(): void {
        close();
      },
    },
    state: {
      get(): CircuitBreakerState {
        return state;
      },
    },
  });

  return run as CircuitBreaker<Args, Value, E>;
}
