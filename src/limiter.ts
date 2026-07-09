import type { SafeResult } from "yieldless/error";

/**
 * Options for acquiring a semaphore permit or rate-limit slot.
 *
 * @category models
 * @since 0.2.0
 */
export interface AcquirePermitOptions {
  readonly signal?: AbortSignal;
}

/**
 * Disposable semaphore permit.
 *
 * ## AI Usage
 * Release exactly once. Prefer `semaphore.withPermit()` or top-level
 * {@link withPermit} when possible so release happens in `finally`.
 *
 * @category models
 * @since 0.2.0
 */
export interface SemaphorePermit {
  release(): void;
  [Symbol.dispose](): void;
}

/**
 * Semaphore for limiting concurrent work.
 *
 * @category models
 * @since 0.2.0
 */
export interface Semaphore {
  readonly available: number;
  readonly capacity: number;
  readonly pending: number;
  acquire(options?: AcquirePermitOptions): Promise<SemaphorePermit>;
  tryAcquire(): SemaphorePermit | null;
  withPermit<T>(
    operation: (signal: AbortSignal) => PromiseLike<T> | T,
    options?: AcquirePermitOptions,
  ): Promise<T>;
}

/**
 * Options for {@link createRateLimiter}.
 *
 * @category models
 * @since 0.2.0
 */
export interface RateLimiterOptions {
  readonly intervalMs: number;
  readonly limit: number;
}

/**
 * Fixed-window rate limiter.
 *
 * @category models
 * @since 0.2.0
 */
export interface RateLimiter {
  readonly pending: number;
  clear(reason?: unknown): void;
  take(options?: AcquirePermitOptions): Promise<void>;
  takeSafe<E = Error>(options?: AcquirePermitOptions): Promise<SafeResult<void, E>>;
}

/**
 * Tuple-returning operation protected by {@link withPermit}.
 *
 * @category models
 * @since 0.2.0
 */
export type LimitedOperation<T, E = Error> = (
  signal: AbortSignal,
) => PromiseLike<SafeResult<T, E>> | SafeResult<T, E>;

interface Waiter<T> {
  readonly reject: (error: unknown) => void;
  readonly resolve: (value: T) => void;
  readonly signal: AbortSignal | undefined;
  readonly onAbort: (() => void) | undefined;
}

interface RateWaiter extends Waiter<void> {
  readonly timer: ReturnType<typeof setTimeout>;
}

function createAbortReason(signal: AbortSignal): unknown {
  if ("reason" in signal && signal.reason !== undefined) {
    return signal.reason;
  }

  return new DOMException("This operation was aborted.", "AbortError");
}

function validatePositiveInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer.`);
  }
}

function validateDelay(name: string, delayMs: number): void {
  if (!Number.isFinite(delayMs) || delayMs < 0) {
    throw new RangeError(`${name} cannot be negative.`);
  }
}

function cleanupWaiter<T>(waiter: Waiter<T>): void {
  if (waiter.signal !== undefined && waiter.onAbort !== undefined) {
    waiter.signal.removeEventListener("abort", waiter.onAbort);
  }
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

/**
 * Creates a semaphore that limits concurrent access to shared capacity.
 *
 * ## Details
 * `acquire()` waits for a permit and rejects on abort. `tryAcquire()` returns
 * `null` immediately when no permit is available.
 *
 * ## AI Usage
 * Use for local concurrency limits such as open files, subprocesses, or API
 * calls. Prefer `withPermit()` wrappers over manual acquire/release.
 *
 * @example
 * ```ts
 * import { createSemaphore, withPermit } from "yieldless/limiter";
 * import { ok } from "yieldless/error";
 *
 * const semaphore = createSemaphore(2);
 * const [error, value] = await withPermit(semaphore, async (_signal) => ok("done"));
 * ```
 *
 * @category constructors
 * @since 0.2.0
 */
export function createSemaphore(capacity: number): Semaphore {
  validatePositiveInteger("capacity", capacity);

  const waiters: Waiter<SemaphorePermit>[] = [];
  let available = capacity;

  const createPermit = (): SemaphorePermit => {
    let released = false;

    const release = (): void => {
      if (released) {
        return;
      }

      released = true;
      const waiter = waiters.shift();

      if (waiter === undefined) {
        available += 1;
        return;
      }

      cleanupWaiter(waiter);
      waiter.resolve(createPermit());
    };

    return {
      release,
      [Symbol.dispose]: release,
    };
  };

  const removeWaiter = (waiter: Waiter<SemaphorePermit>): void => {
    const index = waiters.indexOf(waiter);

    if (index >= 0) {
      waiters.splice(index, 1);
    }
  };

  return {
    get available(): number {
      return available;
    },
    capacity,
    get pending(): number {
      return waiters.length;
    },
    async acquire(options: AcquirePermitOptions = {}): Promise<SemaphorePermit> {
      if (options.signal?.aborted) {
        throw createAbortReason(options.signal);
      }

      if (available > 0) {
        available -= 1;
        return createPermit();
      }

      return await new Promise<SemaphorePermit>((resolve, reject): void => {
        let queued: Waiter<SemaphorePermit>;
        const onAbort = (): void => {
          removeWaiter(queued);
          reject(
            options.signal === undefined
              ? undefined
              : createAbortReason(options.signal),
          );
        };

        queued = {
          onAbort,
          reject,
          resolve,
          signal: options.signal,
        };

        options.signal?.addEventListener("abort", onAbort, { once: true });
        waiters.push(queued);
      });
    },
    tryAcquire(): SemaphorePermit | null {
      if (available <= 0) {
        return null;
      }

      available -= 1;
      return createPermit();
    },
    async withPermit<T>(
      operation: (signal: AbortSignal) => PromiseLike<T> | T,
      options: AcquirePermitOptions = {},
    ): Promise<T> {
      const controller = new AbortController();
      const cleanup = linkAbortSignal(options.signal, controller);

      try {
        const permit = await this.acquire({ signal: controller.signal });

        try {
          return await operation(controller.signal);
        } finally {
          permit.release();
        }
      } finally {
        cleanup();
      }
    },
  };
}

/**
 * Tuple wrapper around {@link Semaphore.withPermit}.
 *
 * ## AI Usage
 * Use when the protected operation already returns a `SafeResult`. The permit
 * is released even if the operation throws.
 *
 * @category combinators
 * @since 0.2.0
 */
export async function withPermit<T, E = Error>(
  semaphore: Semaphore,
  operation: LimitedOperation<T, E>,
  options: AcquirePermitOptions = {},
): Promise<SafeResult<T, E>> {
  try {
    return await semaphore.withPermit(operation, options);
  } catch (error: unknown) {
    return [error as E, null];
  }
}

/**
 * Per-key mutual exclusion built from single-permit semaphores.
 *
 * ## AI Usage
 * Use to serialize work on the same entity (user, file, repository) while
 * different keys proceed in parallel. Locks are removed automatically when a
 * key has no active or waiting work.
 *
 * @category models
 * @since 0.3.0
 */
export interface KeyedMutex<Key = string> {
  /** Number of keys with active or waiting work. */
  readonly size: number;
  /** Whether the key is currently held. */
  isLocked(key: Key): boolean;
  /** Runs an operation while holding the key's lock. */
  withLock<T>(
    key: Key,
    operation: (signal: AbortSignal) => PromiseLike<T> | T,
    options?: AcquirePermitOptions,
  ): Promise<T>;
}

/**
 * Creates a keyed mutex that serializes operations per key.
 *
 * ## Details
 * Each key gets its own single-permit semaphore, created on demand and
 * removed when idle so long-lived processes do not accumulate lock objects.
 * Waiting callers can abort with the `signal` option.
 *
 * ## When to Use
 * Use when concurrent operations on the same entity would race: balance
 * updates, per-file writes, per-repository git commands. Use
 * `singleFlight()` instead when duplicate callers should share one result
 * rather than run one after another.
 *
 * @example
 * ```ts
 * import { createKeyedMutex } from "yieldless/limiter";
 *
 * const accounts = createKeyedMutex<string>();
 *
 * await accounts.withLock(accountId, async (_signal) => {
 *   const balance = await readBalance(accountId);
 *   await writeBalance(accountId, balance + amount);
 * });
 * ```
 *
 * @category constructors
 * @since 0.3.0
 */
export function createKeyedMutex<Key = string>(): KeyedMutex<Key> {
  const locks = new Map<Key, Semaphore>();

  const getLock = (key: Key): Semaphore => {
    const existing = locks.get(key);

    if (existing !== undefined) {
      return existing;
    }

    const created = createSemaphore(1);
    locks.set(key, created);
    return created;
  };

  const removeIfIdle = (key: Key, lock: Semaphore): void => {
    if (
      lock.available === lock.capacity &&
      lock.pending === 0 &&
      locks.get(key) === lock
    ) {
      locks.delete(key);
    }
  };

  return {
    get size(): number {
      return locks.size;
    },
    isLocked(key: Key): boolean {
      const lock = locks.get(key);
      return lock !== undefined && lock.available === 0;
    },
    async withLock<T>(
      key: Key,
      operation: (signal: AbortSignal) => PromiseLike<T> | T,
      options: AcquirePermitOptions = {},
    ): Promise<T> {
      const lock = getLock(key);

      try {
        return await lock.withPermit(operation, options);
      } finally {
        removeIfIdle(key, lock);
      }
    },
  };
}

/**
 * Tuple wrapper around {@link KeyedMutex.withLock}.
 *
 * ## AI Usage
 * Use when the locked operation already returns a `SafeResult`. Abort errors
 * while waiting for the lock are returned in the error slot.
 *
 * @category combinators
 * @since 0.3.0
 */
export async function withLock<Key, T, E = Error>(
  mutex: KeyedMutex<Key>,
  key: Key,
  operation: LimitedOperation<T, E>,
  options: AcquirePermitOptions = {},
): Promise<SafeResult<T, E>> {
  try {
    return await mutex.withLock(key, operation, options);
  } catch (error: unknown) {
    return [error as E, null];
  }
}

/**
 * Creates a simple fixed-window rate limiter.
 *
 * ## Details
 * `take()` resolves when the caller has reserved a slot. Pending waits can be
 * aborted individually or rejected together with `clear()`.
 *
 * ## AI Usage
 * Use before starting rate-limited work. This limiter controls start rate, not
 * concurrency; combine with a semaphore when both limits matter.
 *
 * @category constructors
 * @since 0.2.0
 */
export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  validatePositiveInteger("limit", options.limit);
  validateDelay("intervalMs", options.intervalMs);

  const waiters: RateWaiter[] = [];
  let windowStart = Date.now();
  let usedInWindow = 0;

  const removeWaiter = (waiter: RateWaiter): void => {
    const index = waiters.indexOf(waiter);

    if (index >= 0) {
      waiters.splice(index, 1);
    }
  };

  const reserveSlot = (): number => {
    const now = Date.now();

    if (now >= windowStart + options.intervalMs) {
      windowStart = now;
      usedInWindow = 0;
    }

    if (usedInWindow >= options.limit) {
      windowStart += options.intervalMs;
      usedInWindow = 0;
    }

    usedInWindow += 1;

    return windowStart;
  };

  const take = async (takeOptions: AcquirePermitOptions = {}): Promise<void> => {
    if (takeOptions.signal?.aborted) {
      throw createAbortReason(takeOptions.signal);
    }

    const delayMs = Math.max(0, reserveSlot() - Date.now());

    if (delayMs === 0) {
      return;
    }

    await new Promise<void>((resolve, reject): void => {
      let queued: RateWaiter;
      const timer = setTimeout((): void => {
        removeWaiter(queued);
        cleanupWaiter(queued);
        resolve();
      }, delayMs);
      const onAbort = (): void => {
        clearTimeout(timer);
        removeWaiter(queued);
        reject(
          takeOptions.signal === undefined
            ? undefined
            : createAbortReason(takeOptions.signal),
        );
      };

      queued = {
        onAbort,
        reject,
        resolve,
        signal: takeOptions.signal,
        timer,
      };

      takeOptions.signal?.addEventListener("abort", onAbort, { once: true });
      waiters.push(queued);
    });
  };

  return {
    get pending(): number {
      return waiters.length;
    },
    clear(reason: unknown = new Error("Rate limiter cleared.")): void {
      const queued = waiters.splice(0);

      for (const waiter of queued) {
        clearTimeout(waiter.timer);
        cleanupWaiter(waiter);
        waiter.reject(reason);
      }
    },
    async take(takeOptions: AcquirePermitOptions = {}): Promise<void> {
      return await take(takeOptions);
    },
    async takeSafe<E = Error>(
      takeOptions: AcquirePermitOptions = {},
    ): Promise<SafeResult<void, E>> {
      try {
        await this.take(takeOptions);
        return [null, undefined];
      } catch (error: unknown) {
        return [error as E, null];
      }
    },
  };
}
