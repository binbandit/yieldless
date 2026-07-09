import type { SafeResult } from "yieldless/error";

/**
 * Options for {@link createCache}.
 *
 * ## AI Usage
 * Provide `getKey` for object keys whose JSON representation may be unstable
 * or too large. The `load` function should respect the provided signal.
 *
 * @category models
 * @since 0.2.0
 */
export interface CacheOptions<Key, Value, E = Error> {
  readonly getKey?: (key: Key) => string;
  readonly load: (key: Key, signal: AbortSignal) => PromiseLike<SafeResult<Value, E>> | SafeResult<Value, E>;
  readonly maxSize?: number;
  readonly ttlMs?: number;
}

/**
 * Options for cache reads and refreshes.
 *
 * @category models
 * @since 0.2.0
 */
export interface CacheGetOptions {
  readonly signal?: AbortSignal;
}

/**
 * Snapshot of cache counters and current occupancy.
 *
 * @category models
 * @since 0.2.0
 */
export interface CacheStats {
  readonly hits: number;
  readonly inFlight: number;
  readonly misses: number;
  readonly size: number;
}

/**
 * TTL/LRU cache with shared in-flight loads.
 *
 * ## AI Usage
 * `get()` may start a load, `refresh()` always bypasses the stored value, and
 * `delete()` aborts an in-flight load for that key. Callers should branch on the
 * returned tuple instead of assuming a value.
 *
 * @category models
 * @since 0.2.0
 */
export interface Cache<Key, Value, E = Error> {
  readonly size: number;
  clear(): void;
  delete(key: Key): boolean;
  get(key: Key, options?: CacheGetOptions): Promise<SafeResult<Value, E>>;
  has(key: Key): boolean;
  refresh(key: Key, options?: CacheGetOptions): Promise<SafeResult<Value, E>>;
  stats(): CacheStats;
}

interface CacheEntry<Value> {
  readonly expiresAt: number;
  readonly value: Value;
}

interface InFlight<Value, E> {
  readonly controller: AbortController;
  readonly promise: Promise<SafeResult<Value, E>>;
  /** Callers still waiting on this load. The load is only aborted by caller
   * signals when every remaining waiter has aborted. */
  waiters: number;
}

function createAbortReason(signal: AbortSignal): unknown {
  if ("reason" in signal && signal.reason !== undefined) {
    return signal.reason;
  }

  return new DOMException("This operation was aborted.", "AbortError");
}

function validateOptions(maxSize: number, ttlMs: number): void {
  if (!Number.isInteger(maxSize) || maxSize < 1) {
    throw new RangeError("maxSize must be a positive integer.");
  }

  if (ttlMs !== Number.POSITIVE_INFINITY && (!Number.isFinite(ttlMs) || ttlMs < 0)) {
    throw new RangeError("ttlMs cannot be negative.");
  }
}

function defaultGetKey(key: unknown): string {
  return typeof key === "string" ? key : JSON.stringify(key);
}

/**
 * Creates a small TTL/LRU cache that deduplicates concurrent loads per key.
 *
 * ## Details
 * Successful loads are stored. Failed loads are returned to all waiters but are
 * not cached. A fresh cache hit updates recency for LRU eviction.
 *
 * When several callers share one in-flight load, a caller whose signal aborts
 * receives an abort tuple immediately, but the underlying load keeps running
 * for the remaining waiters. The load itself is only aborted when every waiter
 * has aborted, or when `delete()` / `clear()` is called.
 *
 * ## AI Usage
 * Use this for read-through caches around idempotent lookups. Do not cache
 * user-specific or permission-sensitive data unless the key includes the
 * complete security context.
 *
 * @example
 * ```ts
 * import { createCache } from "yieldless/cache";
 * import { ok } from "yieldless/error";
 *
 * const cache = createCache({
 *   load: async (id: string, _signal) => ok({ id }),
 *   ttlMs: 1_000,
 * });
 *
 * const [error, value] = await cache.get("user_1");
 * ```
 *
 * @category constructors
 * @since 0.2.0
 */
export function createCache<Key, Value, E = Error>(
  options: CacheOptions<Key, Value, E>,
): Cache<Key, Value, E> {
  const maxSize = options.maxSize ?? Number.MAX_SAFE_INTEGER;
  const ttlMs = options.ttlMs ?? Number.POSITIVE_INFINITY;
  const getKey = options.getKey ?? defaultGetKey;
  const entries = new Map<string, CacheEntry<Value>>();
  const inFlight = new Map<string, InFlight<Value, E>>();
  let hits = 0;
  let misses = 0;

  validateOptions(maxSize, ttlMs);

  const getFreshEntry = (key: string): CacheEntry<Value> | undefined => {
    const entry = entries.get(key);

    if (entry === undefined) {
      return undefined;
    }

    if (entry.expiresAt <= Date.now()) {
      entries.delete(key);
      return undefined;
    }

    entries.delete(key);
    entries.set(key, entry);

    return entry;
  };

  const store = (key: string, value: Value): void => {
    entries.set(key, {
      expiresAt: ttlMs === Number.POSITIVE_INFINITY
        ? Number.POSITIVE_INFINITY
        : Date.now() + ttlMs,
      value,
    });

    while (entries.size > maxSize) {
      const oldest = entries.keys().next().value as string | undefined;

      if (oldest === undefined) {
        return;
      }

      entries.delete(oldest);
    }
  };

  const joinLoad = (
    entry: InFlight<Value, E>,
    signal: AbortSignal | undefined,
  ): Promise<SafeResult<Value, E>> => {
    entry.waiters += 1;

    if (signal === undefined) {
      return entry.promise;
    }

    if (signal.aborted) {
      entry.waiters -= 1;

      if (entry.waiters === 0) {
        entry.controller.abort(createAbortReason(signal));
      }

      return Promise.resolve([createAbortReason(signal) as E, null]);
    }

    return new Promise<SafeResult<Value, E>>((resolve): void => {
      let settled = false;

      const onAbort = (): void => {
        if (settled) {
          return;
        }

        settled = true;
        entry.waiters -= 1;

        if (entry.waiters === 0) {
          entry.controller.abort(createAbortReason(signal));
        }

        resolve([createAbortReason(signal) as E, null]);
      };

      signal.addEventListener("abort", onAbort, { once: true });

      void entry.promise.then((result): void => {
        if (settled) {
          return;
        }

        settled = true;
        signal.removeEventListener("abort", onAbort);
        resolve(result);
      });
    });
  };

  const loadFresh = (
    originalKey: Key,
    key: string,
    signal: AbortSignal | undefined,
  ): Promise<SafeResult<Value, E>> => {
    const existing = inFlight.get(key);

    if (existing !== undefined) {
      return joinLoad(existing, signal);
    }

    const controller = new AbortController();
    const promise = Promise.resolve()
      .then(async (): Promise<SafeResult<Value, E>> => {
        if (controller.signal.aborted) {
          return [createAbortReason(controller.signal) as E, null];
        }

        try {
          const result = await options.load(originalKey, controller.signal);

          if (result[0] === null) {
            store(key, result[1] as Value);
          }

          return result;
        } catch (error: unknown) {
          return [error as E, null];
        }
      })
      .finally((): void => {
        inFlight.delete(key);
      });

    const entry: InFlight<Value, E> = {
      controller,
      promise,
      waiters: 0,
    };

    inFlight.set(key, entry);

    return joinLoad(entry, signal);
  };

  return {
    get size(): number {
      return entries.size;
    },
    clear(): void {
      entries.clear();

      for (const entry of inFlight.values()) {
        entry.controller.abort(new Error("Cache cleared."));
      }

      inFlight.clear();
    },
    delete(key: Key): boolean {
      const cacheKey = getKey(key);
      const deleted = entries.delete(cacheKey);
      const running = inFlight.get(cacheKey);

      if (running !== undefined) {
        running.controller.abort(new Error("Cache entry deleted."));
        inFlight.delete(cacheKey);
      }

      return deleted || running !== undefined;
    },
    async get(
      key: Key,
      getOptions: CacheGetOptions = {},
    ): Promise<SafeResult<Value, E>> {
      const cacheKey = getKey(key);
      const entry = getFreshEntry(cacheKey);

      if (entry !== undefined) {
        hits += 1;
        return [null, entry.value];
      }

      misses += 1;

      return await loadFresh(key, cacheKey, getOptions.signal);
    },
    has(key: Key): boolean {
      return getFreshEntry(getKey(key)) !== undefined;
    },
    async refresh(
      key: Key,
      getOptions: CacheGetOptions = {},
    ): Promise<SafeResult<Value, E>> {
      const cacheKey = getKey(key);

      entries.delete(cacheKey);
      misses += 1;

      return await loadFresh(key, cacheKey, getOptions.signal);
    },
    stats(): CacheStats {
      return {
        hits,
        inFlight: inFlight.size,
        misses,
        size: entries.size,
      };
    },
  };
}
