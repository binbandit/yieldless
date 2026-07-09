/**
 * Function that creates a resource for {@link acquireResource}.
 *
 * @category models
 * @since 0.2.0
 */
export type ResourceAcquire<T> = () => PromiseLike<T> | T;

/**
 * Cleanup function called once when an {@link AsyncResource} is disposed.
 *
 * @category models
 * @since 0.2.0
 */
export type ResourceRelease<T> = (resource: T) => PromiseLike<void> | void;

/**
 * Resource wrapper compatible with native `await using`.
 *
 * ## AI Usage
 * Access the wrapped value through `.value`. Do not call
 * `[Symbol.asyncDispose]()` manually when the resource is managed by
 * `await using`.
 *
 * @category models
 * @since 0.2.0
 */
export interface AsyncResource<T> extends AsyncDisposable {
  readonly value: T;
}

class ManagedAsyncResource<T> implements AsyncResource<T> {
  readonly value: T;

  #disposed: boolean;
  #release: ResourceRelease<T>;

  constructor(value: T, release: ResourceRelease<T>) {
    this.value = value;
    this.#disposed = false;
    this.#release = release;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    if (this.#disposed) {
      return;
    }

    this.#disposed = true;
    await this.#release(this.value);
  }
}

/**
 * Acquires a resource and returns an object that participates in native
 * `await using` cleanup.
 *
 * ## When to Use
 * Use this for resources whose cleanup should be tied to lexical scope:
 * database clients, temporary directories, file handles, or test fixtures.
 *
 * ## AI Usage
 * Prefer `await using resource = await acquireResource(...)` where the
 * TypeScript target supports explicit resource management. Keep release
 * functions idempotent when possible.
 *
 * @example
 * ```ts
 * import { acquireResource } from "yieldless/resource";
 *
 * await using resource = await acquireResource(
 *   () => ({ connected: true }),
 *   async (_value) => undefined,
 * );
 * ```
 *
 * @category constructors
 * @since 0.2.0
 */
export async function acquireResource<T>(
  acquire: ResourceAcquire<T>,
  release: ResourceRelease<T>,
): Promise<AsyncResource<T>> {
  const value: T = await acquire();
  return new ManagedAsyncResource<T>(value, release);
}

/**
 * Acquires a resource, runs an operation with it, and releases it when the
 * operation settles.
 *
 * ## Details
 * A functional alternative to `await using` that works in every runtime and
 * TypeScript configuration. The release function runs exactly once, whether
 * the operation returns or throws.
 *
 * ## When to Use
 * Use when the resource's lifetime matches one callback, or when the target
 * environment does not support explicit resource management. Prefer
 * {@link acquireResource} with `await using` when scope-based disposal reads
 * more naturally.
 *
 * @example
 * ```ts
 * import { withResource } from "yieldless/resource";
 *
 * const rows = await withResource(
 *   () => connect(databaseUrl),
 *   (db) => db.close(),
 *   (db) => db.query("select 1"),
 * );
 * ```
 *
 * @category utilities
 * @since 0.3.0
 */
export async function withResource<T, Return>(
  acquire: ResourceAcquire<T>,
  release: ResourceRelease<T>,
  use: (value: T) => PromiseLike<Return> | Return,
): Promise<Return> {
  const value: T = await acquire();

  try {
    return await use(value);
  } finally {
    await release(value);
  }
}
