import type { SafeResult } from "yieldless/error";

/**
 * Options for {@link createTimeoutSignal}.
 *
 * @category models
 * @since 0.2.0
 */
export interface TimeoutSignalOptions {
  /** Parent signal whose abort reason is forwarded to the derived signal. */
  readonly signal?: AbortSignal;
  /** Custom timeout reason. Defaults to {@link TimeoutError}. */
  readonly reason?: unknown;
}

/**
 * Options for {@link withTimeout}.
 *
 * @category models
 * @since 0.2.0
 */
export interface WithTimeoutOptions extends TimeoutSignalOptions {
  readonly timeoutMs: number;
}

/**
 * Disposable derived abort signal.
 *
 * ## AI Usage
 * Dispose the linked signal when the surrounding operation settles so parent
 * listeners are removed.
 *
 * @category models
 * @since 0.3.0
 */
export interface LinkedSignal extends Disposable {
  readonly signal: AbortSignal;
  abort(reason?: unknown): void;
}

/**
 * Disposable derived timeout signal.
 *
 * ## AI Usage
 * Dispose the timeout signal when the surrounding operation settles. Prefer
 * {@link withTimeout} when you do not need to manage the signal manually.
 *
 * @category models
 * @since 0.2.0
 */
export interface TimeoutSignal extends LinkedSignal {}

/**
 * Default error used when a timeout expires.
 *
 * @category errors
 * @since 0.2.0
 */
export class TimeoutError extends Error {
  readonly code: "ERR_TIMEOUT";
  readonly timeoutMs: number;

  constructor(timeoutMs: number, message = `Operation timed out after ${timeoutMs}ms.`) {
    super(message);
    this.name = "TimeoutError";
    this.code = "ERR_TIMEOUT";
    this.timeoutMs = timeoutMs;
  }
}

function createAbortReason(signal: AbortSignal): unknown {
  if ("reason" in signal && signal.reason !== undefined) {
    return signal.reason;
  }

  return new DOMException("This operation was aborted.", "AbortError");
}

function throwIfAborted(signal: AbortSignal): void {
  if (typeof signal.throwIfAborted === "function") {
    signal.throwIfAborted();
    return;
  }

  if (signal.aborted) {
    throw createAbortReason(signal);
  }
}

class TimeoutSignalController implements TimeoutSignal {
  readonly signal: AbortSignal;

  #controller: AbortController;
  #cleanupParent: () => void;
  #disposed: boolean;
  #timer: ReturnType<typeof setTimeout> | null;

  constructor(timeoutMs: number, options: TimeoutSignalOptions) {
    this.#controller = new AbortController();
    this.signal = this.#controller.signal;
    this.#disposed = false;
    this.#timer = null;
    this.#cleanupParent = this.linkParentSignal(options.signal);

    if (!this.signal.aborted) {
      this.#timer = setTimeout((): void => {
        this.abort(options.reason ?? new TimeoutError(timeoutMs));
      }, timeoutMs);
    }
  }

  abort(reason?: unknown): void {
    if (this.signal.aborted) {
      this[Symbol.dispose]();
      return;
    }

    this.#controller.abort(reason);
    this[Symbol.dispose]();
  }

  [Symbol.dispose](): void {
    if (this.#disposed) {
      return;
    }

    this.#disposed = true;
    this.#cleanupParent();

    if (this.#timer !== null) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
  }

  private linkParentSignal(signal: AbortSignal | undefined): () => void {
    if (signal === undefined) {
      return (): void => undefined;
    }

    if (signal.aborted) {
      this.#controller.abort(createAbortReason(signal));
      return (): void => undefined;
    }

    const onAbort = (): void => {
      this.abort(createAbortReason(signal));
    };

    signal.addEventListener("abort", onAbort, { once: true });

    return (): void => {
      signal.removeEventListener("abort", onAbort);
    };
  }
}

/**
 * Creates a derived AbortSignal that aborts when either the parent signal
 * aborts or the timeout expires. Dispose it to clear timers and listeners.
 *
 * ## AI Usage
 * Use this for multi-call scopes that need the same deadline. Always dispose it
 * in `finally` or with `using` so timers and parent listeners are cleared.
 *
 * @example
 * ```ts
 * import { createTimeoutSignal } from "yieldless/signal";
 *
 * const timeout = createTimeoutSignal(1_000);
 * try {
 *   timeout.signal.throwIfAborted();
 * } finally {
 *   timeout[Symbol.dispose]();
 * }
 * ```
 *
 * @category constructors
 * @since 0.2.0
 */
export function createTimeoutSignal(
  timeoutMs: number,
  options: TimeoutSignalOptions = {},
): TimeoutSignal {
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
    throw new RangeError("timeoutMs must be a non-negative finite number.");
  }

  return new TimeoutSignalController(timeoutMs, options);
}

class LinkedSignalController implements LinkedSignal {
  readonly signal: AbortSignal;

  #controller: AbortController;
  #cleanups: (() => void)[];
  #disposed: boolean;

  constructor(signals: readonly (AbortSignal | undefined)[]) {
    this.#controller = new AbortController();
    this.signal = this.#controller.signal;
    this.#cleanups = [];
    this.#disposed = false;

    for (const parent of signals) {
      if (parent === undefined) {
        continue;
      }

      if (parent.aborted) {
        this.abort(createAbortReason(parent));
        break;
      }

      const onAbort = (): void => {
        this.abort(createAbortReason(parent));
      };

      parent.addEventListener("abort", onAbort, { once: true });
      this.#cleanups.push((): void => {
        parent.removeEventListener("abort", onAbort);
      });
    }
  }

  abort(reason?: unknown): void {
    if (!this.signal.aborted) {
      this.#controller.abort(reason);
    }

    this[Symbol.dispose]();
  }

  [Symbol.dispose](): void {
    if (this.#disposed) {
      return;
    }

    this.#disposed = true;

    for (const cleanup of this.#cleanups) {
      cleanup();
    }

    this.#cleanups = [];
  }
}

/**
 * Derives one abort signal from several parents. The derived signal aborts as
 * soon as any parent aborts, with that parent's reason.
 *
 * ## When to Use
 * Use when an operation must respect several cancellation sources at once,
 * such as a request signal plus a shutdown signal. `undefined` entries are
 * skipped so optional signals can be passed straight through.
 *
 * ## AI Usage
 * Dispose the linked signal (or call `abort()`) when the operation settles so
 * parent listeners are removed. Use `using` where available.
 *
 * @example
 * ```ts
 * import { anySignal } from "yieldless/signal";
 *
 * using linked = anySignal([requestSignal, shutdownSignal]);
 * await fetch(url, { signal: linked.signal });
 * ```
 *
 * @category constructors
 * @since 0.3.0
 */
export function anySignal(
  signals: readonly (AbortSignal | undefined)[],
): LinkedSignal {
  return new LinkedSignalController(signals);
}

/**
 * Checks whether a caught value is a cancellation error.
 *
 * ## Details
 * Matches the platform convention used across Yieldless: `DOMException` (or
 * any `Error`) whose `name` is `"AbortError"`.
 *
 * ## When to Use
 * Use in error branches to separate cooperative cancellation, which is
 * usually silent, from real failures that should be logged or retried.
 *
 * @example
 * ```ts
 * import { isAbortError } from "yieldless/signal";
 *
 * const [error, value] = await loadData({ signal });
 *
 * if (error !== null && !isAbortError(error)) {
 *   logger.error("load failed", error);
 * }
 * ```
 *
 * @category guards
 * @since 0.3.0
 */
export function isAbortError(value: unknown): boolean {
  return value instanceof Error && value.name === "AbortError";
}

/**
 * Runs an abort-aware operation with a deadline and cleans up the derived
 * signal automatically when the operation settles.
 *
 * ## When to Use
 * Use this for one operation that accepts an `AbortSignal`, such as fetch,
 * polling, subprocess work, or custom async functions.
 *
 * ## AI Usage
 * The callback must pass the provided signal into nested cancellable APIs.
 * `withTimeout()` throws on timeout; wrap with `safeTry` when you need tuple
 * errors.
 *
 * @example
 * ```ts
 * import { withTimeout } from "yieldless/signal";
 *
 * const value = await withTimeout(async (_signal) => "done", {
 *   timeoutMs: 1_000,
 * });
 * ```
 *
 * @category utilities
 * @since 0.2.0
 */
export async function withTimeout<T>(
  operation: (signal: AbortSignal) => PromiseLike<T> | T,
  options: WithTimeoutOptions,
): Promise<T> {
  const timeout = createTimeoutSignal(options.timeoutMs, options);

  try {
    throwIfAborted(timeout.signal);
    return await operation(timeout.signal);
  } finally {
    timeout[Symbol.dispose]();
  }
}

/**
 * Tuple wrapper for {@link withTimeout}.
 *
 * ## When to Use
 * Use inside tuple pipelines so a timeout or abort becomes `[error, null]`
 * instead of a rejection. The timeout case is a {@link TimeoutError}.
 *
 * @example
 * ```ts
 * import { withTimeoutSafe } from "yieldless/signal";
 *
 * const [error, value] = await withTimeoutSafe(
 *   (signal) => loadReport(signal),
 *   { timeoutMs: 5_000 },
 * );
 * ```
 *
 * @category utilities
 * @since 0.3.0
 */
export async function withTimeoutSafe<T, E = Error>(
  operation: (signal: AbortSignal) => PromiseLike<T> | T,
  options: WithTimeoutOptions,
): Promise<SafeResult<T, E | TimeoutError>> {
  try {
    return [null, await withTimeout(operation, options)];
  } catch (error: unknown) {
    return [error as E | TimeoutError, null];
  }
}
