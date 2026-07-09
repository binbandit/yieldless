import type { SafeResult } from "yieldless/error";
import { sleep } from "yieldless/timer";

/**
 * Jitter strategy for schedule delays.
 *
 * @category models
 * @since 0.2.0
 */
export type ScheduleJitter =
  | "full"
  | "none"
  | ((delayMs: number, attempt: number) => number);

/**
 * Runtime state passed to a {@link SchedulePolicy}.
 *
 * ## AI Usage
 * Policies should inspect this immutable state and return a decision. Keep
 * business-specific retry filtering in the operation or caller.
 *
 * @category models
 * @since 0.2.0
 */
export interface ScheduleState<E = unknown> {
  readonly attempt: number;
  readonly elapsedMs: number;
  readonly error?: E;
  readonly signal: AbortSignal;
}

/**
 * Decision returned by a schedule policy.
 *
 * @category models
 * @since 0.2.0
 */
export interface ScheduleDecision {
  readonly continue: boolean;
  readonly delayMs: number;
}

/**
 * Pure policy that decides whether to continue and how long to wait.
 *
 * @category models
 * @since 0.2.0
 */
export type SchedulePolicy<E = unknown> = (
  state: ScheduleState<E>,
) => ScheduleDecision;

/**
 * Options for {@link exponentialBackoff}.
 *
 * @category models
 * @since 0.2.0
 */
export interface ExponentialBackoffOptions {
  readonly baseDelayMs?: number;
  readonly factor?: number;
  readonly jitter?: ScheduleJitter;
  readonly maxDelayMs?: number;
}

/**
 * Options for {@link runScheduled}.
 *
 * @category models
 * @since 0.2.0
 */
export interface RunScheduleOptions {
  readonly signal?: AbortSignal;
}

/**
 * Tuple-returning operation driven by {@link runScheduled}.
 *
 * @category models
 * @since 0.2.0
 */
export type ScheduledOperation<T, E = Error> = (
  attempt: number,
  signal: AbortSignal,
) => PromiseLike<SafeResult<T, E>> | SafeResult<T, E>;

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

function validatePositiveInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer.`);
  }
}

function normalizeDelay(delayMs: number): number {
  return Math.max(0, delayMs);
}

function applyJitter(
  delayMs: number,
  attempt: number,
  jitter: ScheduleJitter,
): number {
  if (jitter === "none") {
    return delayMs;
  }

  if (jitter === "full") {
    return Math.random() * delayMs;
  }

  return normalizeDelay(jitter(delayMs, attempt));
}

/**
 * Creates a policy that continues immediately.
 *
 * @category constructors
 * @since 0.2.0
 */
export function continueNow<E = unknown>(): SchedulePolicy<E> {
  return (): ScheduleDecision => ({
    continue: true,
    delayMs: 0,
  });
}

/**
 * Creates a policy that always stops.
 *
 * @category constructors
 * @since 0.2.0
 */
export function stopSchedule<E = unknown>(): SchedulePolicy<E> {
  return (): ScheduleDecision => ({
    continue: false,
    delayMs: 0,
  });
}

/**
 * Creates a policy that always continues after a fixed delay.
 *
 * ## AI Usage
 * Prefer this for polling cadence. For retry backoff, use
 * {@link exponentialBackoff} and combine it with {@link maxAttempts}.
 *
 * @category constructors
 * @since 0.2.0
 */
export function fixedDelay<E = unknown>(delayMs: number): SchedulePolicy<E> {
  validateDelay("delayMs", delayMs);

  return (): ScheduleDecision => ({
    continue: true,
    delayMs,
  });
}

/**
 * Creates an exponential backoff policy.
 *
 * ## Details
 * Defaults to full jitter, a base delay of 100ms, factor 2, and a 30 second
 * maximum delay.
 *
 * ## AI Usage
 * Combine with {@link maxAttempts} or {@link maxElapsedTime}; backoff alone
 * continues forever.
 *
 * @category constructors
 * @since 0.2.0
 */
export function exponentialBackoff<E = unknown>(
  options: ExponentialBackoffOptions = {},
): SchedulePolicy<E> {
  const baseDelayMs = options.baseDelayMs ?? 100;
  const factor = options.factor ?? 2;
  const jitter = options.jitter ?? "full";
  const maxDelayMs = options.maxDelayMs ?? 30_000;

  validateDelay("baseDelayMs", baseDelayMs);
  validateDelay("maxDelayMs", maxDelayMs);

  if (!Number.isFinite(factor) || factor < 1) {
    throw new RangeError("factor must be at least 1.");
  }

  return (state): ScheduleDecision => {
    const cappedDelay = Math.min(
      baseDelayMs * factor ** (state.attempt - 1),
      maxDelayMs,
    );

    return {
      continue: true,
      delayMs: applyJitter(cappedDelay, state.attempt, jitter),
    };
  };
}

/**
 * Stops a schedule after a maximum number of attempts.
 *
 * @category constructors
 * @since 0.2.0
 */
export function maxAttempts<E = unknown>(attempts: number): SchedulePolicy<E> {
  validatePositiveInteger("attempts", attempts);

  return (state): ScheduleDecision => ({
    continue: state.attempt < attempts,
    delayMs: 0,
  });
}

/**
 * Stops a schedule after the elapsed runtime reaches a limit.
 *
 * @category constructors
 * @since 0.2.0
 */
export function maxElapsedTime<E = unknown>(
  maxElapsedMs: number,
): SchedulePolicy<E> {
  validateDelay("maxElapsedMs", maxElapsedMs);

  return (state): ScheduleDecision => ({
    continue: state.elapsedMs < maxElapsedMs,
    delayMs: 0,
  });
}

/**
 * Combines policies into a single policy.
 *
 * ## Details
 * The composed policy stops when any child policy stops. When every policy
 * continues, the largest child delay is used.
 *
 * ## AI Usage
 * Compose a stopping policy with a delay policy. For example,
 * `composeSchedules(maxAttempts(5), exponentialBackoff())`.
 *
 * @category combinators
 * @since 0.2.0
 */
export function composeSchedules<E = unknown>(
  ...policies: readonly SchedulePolicy<E>[]
): SchedulePolicy<E> {
  return (state): ScheduleDecision => {
    let delayMs = 0;

    for (const policy of policies) {
      const decision = policy(state);

      if (!decision.continue) {
        return {
          continue: false,
          delayMs: 0,
        };
      }

      delayMs = Math.max(delayMs, decision.delayMs);
    }

    return {
      continue: true,
      delayMs,
    };
  };
}

/**
 * Evaluates a schedule policy and normalizes the delay.
 *
 * @category utilities
 * @since 0.2.0
 */
export function getScheduleDecision<E>(
  policy: SchedulePolicy<E>,
  state: ScheduleState<E>,
): ScheduleDecision {
  if (state.signal.aborted) {
    return {
      continue: false,
      delayMs: 0,
    };
  }

  const decision = policy(state);

  return {
    continue: decision.continue,
    delayMs: normalizeDelay(decision.delayMs),
  };
}

/**
 * Waits according to a schedule decision and returns a tuple.
 *
 * ## AI Usage
 * Use this when manually orchestrating a loop with custom success or failure
 * logic. For ordinary tuple retry loops, use {@link runScheduled}.
 *
 * @category utilities
 * @since 0.2.0
 */
export async function waitForSchedule<E = Error>(
  policy: SchedulePolicy<E>,
  state: ScheduleState<E>,
): Promise<SafeResult<void, E>> {
  const decision = getScheduleDecision(policy, state);

  if (!decision.continue) {
    return [state.error as E, null];
  }

  try {
    await sleep(decision.delayMs, { signal: state.signal });
    return [null, undefined];
  } catch (error: unknown) {
    return [error as E, null];
  }
}

/**
 * Re-runs a tuple operation according to a reusable schedule policy.
 *
 * ## When to Use
 * Use `runScheduled()` when `safeRetry()` is too specific and you want delay,
 * attempt, or elapsed-time rules that can also drive polling or custom loops.
 *
 * ## AI Usage
 * Keep the policy responsible for timing and stopping. Keep the operation
 * responsible for whether a returned error is retryable.
 *
 * @example
 * ```ts
 * import { composeSchedules, exponentialBackoff, maxAttempts, runScheduled } from "yieldless/schedule";
 * import { ok } from "yieldless/error";
 *
 * const [error, value] = await runScheduled(
 *   async (_attempt, _signal) => ok("ready"),
 *   composeSchedules(maxAttempts(3), exponentialBackoff({ baseDelayMs: 10 })),
 * );
 * ```
 *
 * @category combinators
 * @since 0.2.0
 */
export async function runScheduled<T, E = Error>(
  operation: ScheduledOperation<T, E>,
  policy: SchedulePolicy<E>,
  options: RunScheduleOptions = {},
): Promise<SafeResult<T, E>> {
  const controller = new AbortController();
  const cleanup = linkAbortSignal(options.signal, controller);
  const startedAt = Date.now();

  try {
    for (let attempt = 1; ; attempt += 1) {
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

      const [waitError] = await waitForSchedule(policy, {
        attempt,
        elapsedMs: Date.now() - startedAt,
        error: result[0],
        signal: controller.signal,
      });

      if (waitError !== null) {
        return [waitError, null];
      }
    }
  } finally {
    cleanup();
  }
}
