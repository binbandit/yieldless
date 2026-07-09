import type { SafeResult } from "yieldless/error";
import { createTimeoutSignal } from "yieldless/signal";

/**
 * Options for {@link sleep} and {@link sleepSafe}.
 *
 * @category models
 * @since 0.2.0
 */
export interface SleepOptions {
  readonly signal?: AbortSignal;
}

/**
 * Tuple-returning operation called by {@link poll}.
 *
 * @category models
 * @since 0.2.0
 */
export type PollOperation<T, E = Error> = (
  attempt: number,
  signal: AbortSignal,
) => PromiseLike<SafeResult<T, E>> | SafeResult<T, E>;

/**
 * Options for {@link poll}.
 *
 * ## AI Usage
 * Use `shouldContinue` to stop polling for deterministic failures. Use
 * `timeoutMs` for a total deadline, not per-attempt timeout.
 *
 * @category models
 * @since 0.2.0
 */
export interface PollOptions<E = Error> {
  readonly intervalMs: number;
  readonly maxAttempts?: number;
  readonly signal?: AbortSignal;
  readonly shouldContinue?: (error: E, attempt: number) => boolean;
  readonly timeoutMs?: number;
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

function validateDelay(name: string, delayMs: number): void {
  if (!Number.isFinite(delayMs) || delayMs < 0) {
    throw new RangeError(`${name} cannot be negative.`);
  }
}

function validatePollOptions<E>(options: PollOptions<E>): void {
  validateDelay("intervalMs", options.intervalMs);

  if (options.timeoutMs !== undefined) {
    validateDelay("timeoutMs", options.timeoutMs);
  }

  if (
    options.maxAttempts !== undefined &&
    (!Number.isInteger(options.maxAttempts) || options.maxAttempts < 1)
  ) {
    throw new RangeError("maxAttempts must be a positive integer.");
  }
}

/**
 * Waits for a duration and rejects with the abort reason if the signal aborts.
 *
 * ## AI Usage
 * Use this instead of raw `setTimeout` inside async functions so parent
 * cancellation can stop the wait and clear the timer.
 *
 * @example
 * ```ts
 * import { sleep } from "yieldless/timer";
 *
 * await sleep(100);
 * ```
 *
 * @category utilities
 * @since 0.2.0
 */
export async function sleep(
  delayMs: number,
  options: SleepOptions = {},
): Promise<void> {
  validateDelay("delayMs", delayMs);

  const signal = options.signal;

  if (signal?.aborted) {
    throw createAbortReason(signal);
  }

  if (delayMs === 0) {
    return;
  }

  await new Promise<void>((resolve, reject): void => {
    const timer = setTimeout((): void => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);

    const onAbort = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(signal === undefined ? undefined : createAbortReason(signal));
    };

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Tuple wrapper for {@link sleep}.
 *
 * ## AI Usage
 * Use in tuple-returning workflows where an aborted delay should return
 * `[error, null]` instead of rejecting.
 *
 * @category utilities
 * @since 0.2.0
 */
export async function sleepSafe<E = Error>(
  delayMs: number,
  options: SleepOptions = {},
): Promise<SafeResult<void, E>> {
  try {
    await sleep(delayMs, options);
    return [null, undefined];
  } catch (error: unknown) {
    return [error as E, null];
  }
}

/**
 * Repeats a tuple-returning operation at a fixed interval until it succeeds,
 * stops retrying, times out, or is aborted.
 *
 * ## Details
 * The same derived signal is used for attempts and interval waits. A timeout is
 * treated as an error tuple with the timeout abort reason.
 *
 * ## AI Usage
 * Use `poll()` when success is indicated by the operation returning
 * `[null, value]`. If the operation needs exponential or custom delays, use
 * `runScheduled()` from `yieldless/schedule` instead.
 *
 * @example
 * ```ts
 * import { poll } from "yieldless/timer";
 * import { err, ok } from "yieldless/error";
 *
 * const [error, value] = await poll(
 *   (attempt, _signal) => attempt >= 2 ? ok("ready") : err(new Error("wait")),
 *   { intervalMs: 10, maxAttempts: 3 },
 * );
 * ```
 *
 * @category combinators
 * @since 0.2.0
 */
export async function poll<T, E = Error>(
  operation: PollOperation<T, E>,
  options: PollOptions<E>,
): Promise<SafeResult<T, E>> {
  validatePollOptions(options);

  const controller = new AbortController();
  const cleanupParent = linkAbortSignal(options.signal, controller);
  const timeoutOptions = { signal: controller.signal };
  const timeout =
    options.timeoutMs === undefined
      ? null
      : createTimeoutSignal(options.timeoutMs, timeoutOptions);
  const signal = timeout?.signal ?? controller.signal;
  const shouldContinue = options.shouldContinue ?? (() => true);
  let lastResult: SafeResult<T, E> | undefined;

  try {
    for (let attempt = 1; ; attempt += 1) {
      if (signal.aborted) {
        return [createAbortReason(signal) as E, null];
      }

      try {
        lastResult = await operation(attempt, signal);
      } catch (error: unknown) {
        lastResult = [error as E, null];
      }

      if (lastResult[0] === null) {
        return lastResult;
      }

      if (
        attempt >= (options.maxAttempts ?? Number.POSITIVE_INFINITY) ||
        !shouldContinue(lastResult[0], attempt)
      ) {
        return lastResult;
      }

      try {
        await sleep(options.intervalMs, { signal });
      } catch (error: unknown) {
        return [error as E, null];
      }
    }
  } finally {
    timeout?.[Symbol.dispose]();
    cleanupParent();
  }
}
