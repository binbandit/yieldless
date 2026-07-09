import type { SafeResult } from "yieldless/error";

/**
 * Tuple-returning operation called by {@link safeRetry}.
 *
 * ## Contract
 * Attempts are 1-based. The signal is aborted when the caller cancels the retry
 * loop or when the loop is otherwise stopped.
 *
 * @category models
 * @since 0.2.0
 */
export type RetryOperation<T, E = Error> = (
  attempt: number,
  signal: AbortSignal,
) => PromiseLike<SafeResult<T, E>> | SafeResult<T, E>;

/**
 * Jitter strategy for retry delays.
 *
 * @category models
 * @since 0.2.0
 */
export type RetryJitter =
  | "full"
  | "none"
  | ((delayMs: number, attempt: number) => number);

/**
 * State passed to {@link RetryOptions.onRetry}.
 *
 * @category models
 * @since 0.2.0
 */
export interface RetryState<E> {
  readonly attempt: number;
  readonly delayMs: number;
  readonly error: E;
  readonly signal: AbortSignal;
}

/**
 * Options for {@link safeRetry}.
 *
 * ## AI Usage
 * Use `shouldRetry` to avoid retrying validation errors, authentication
 * failures, or other deterministic failures. Keep `onRetry` observability-only;
 * throwing from it stops the loop.
 *
 * @category models
 * @since 0.2.0
 */
export interface RetryOptions<E = Error> {
  /** Parent signal that aborts the retry loop and current attempt. */
  readonly signal?: AbortSignal;
  /** Maximum attempts including the first call. Defaults to 3. */
  readonly maxAttempts?: number;
  /** Initial backoff delay in milliseconds. Defaults to 100. */
  readonly baseDelayMs?: number;
  /** Upper bound for computed backoff delay. Defaults to 30 seconds. */
  readonly maxDelayMs?: number;
  /** Exponential multiplier. Defaults to 2. */
  readonly factor?: number;
  /** Jitter strategy. Defaults to full jitter. */
  readonly jitter?: RetryJitter;
  /** Predicate that decides whether an error should be retried. */
  readonly shouldRetry?: (error: E, attempt: number) => boolean;
  /** Hook called before sleeping between attempts. */
  readonly onRetry?: (
    state: RetryState<E>,
  ) => void | PromiseLike<void>;
}

function createAbortReason(signal: AbortSignal): unknown {
  if ("reason" in signal) {
    return signal.reason;
  }

  return new DOMException("This operation was aborted.", "AbortError");
}

function computeDelay<E>(
  attempt: number,
  options: RetryOptions<E>,
): number {
  const baseDelayMs: number = options.baseDelayMs ?? 100;
  const maxDelayMs: number = options.maxDelayMs ?? 30_000;
  const factor: number = options.factor ?? 2;
  const cappedDelay: number = Math.min(
    baseDelayMs * factor ** (attempt - 1),
    maxDelayMs,
  );
  const jitter: RetryJitter = options.jitter ?? "full";

  if (jitter === "none") {
    return cappedDelay;
  }

  if (jitter === "full") {
    return Math.random() * cappedDelay;
  }

  return jitter(cappedDelay, attempt);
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

async function sleep(delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    throw createAbortReason(signal);
  }

  if (delayMs <= 0) {
    return;
  }

  await new Promise<void>((resolve, reject): void => {
    const timer = setTimeout((): void => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);

    const onAbort = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      reject(createAbortReason(signal));
    };

    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function validateRetryOptions<E>(options: RetryOptions<E>): void {
  if ((options.maxAttempts ?? 3) < 1) {
    throw new RangeError("maxAttempts must be at least 1.");
  }

  if ((options.baseDelayMs ?? 100) < 0) {
    throw new RangeError("baseDelayMs cannot be negative.");
  }

  if ((options.maxDelayMs ?? 30_000) < 0) {
    throw new RangeError("maxDelayMs cannot be negative.");
  }

  if ((options.factor ?? 2) < 1) {
    throw new RangeError("factor must be at least 1.");
  }
}

/**
 * Retries a tuple-returning operation with exponential backoff and abort-aware
 * delays.
 *
 * ## Details
 * The operation is called at most `maxAttempts` times. Thrown errors are
 * captured as tuple failures. Delay waits respect the derived abort signal, so
 * canceled parents do not leave timers running.
 *
 * ## AI Usage
 * Use `safeRetry()` for transient failures around IO. Do not retry operations
 * that are not idempotent unless the operation itself provides idempotency keys
 * or transactional safety.
 *
 * @example
 * ```ts
 * import { safeRetry } from "yieldless/retry";
 * import { ok } from "yieldless/error";
 *
 * const [error, value] = await safeRetry(
 *   async (_attempt, _signal) => ok("ready"),
 *   { maxAttempts: 3, baseDelayMs: 50 },
 * );
 * ```
 *
 * @category combinators
 * @since 0.2.0
 */
export async function safeRetry<T, E = Error>(
  operation: RetryOperation<T, E>,
  options: RetryOptions<E> = {},
): Promise<SafeResult<T, E>> {
  validateRetryOptions(options);

  const controller = new AbortController();
  const cleanup = linkAbortSignal(options.signal, controller);
  const maxAttempts: number = options.maxAttempts ?? 3;
  const shouldRetry =
    options.shouldRetry ??
    (() => true);

  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (controller.signal.aborted) {
        return [createAbortReason(controller.signal) as E, null];
      }

      let result: SafeResult<T, E>;

      try {
        result = await operation(attempt, controller.signal);
      } catch (error: unknown) {
        result = [error as E, null];
      }

      if (result[0] === null) {
        return result;
      }

      if (attempt >= maxAttempts || !shouldRetry(result[0], attempt)) {
        return result;
      }

      const delayMs = computeDelay(attempt, options);

      if (options.onRetry !== undefined) {
        try {
          await options.onRetry({
            attempt,
            delayMs,
            error: result[0],
            signal: controller.signal,
          });
        } catch (error: unknown) {
          return [error as E, null];
        }
      }

      try {
        await sleep(delayMs, controller.signal);
      } catch (error: unknown) {
        return [error as E, null];
      }
    }

    return [new Error("Retry loop completed without a result.") as E, null];
  } finally {
    cleanup();
  }
}
