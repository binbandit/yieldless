/**
 * Function shape accepted by {@link inject}.
 *
 * ## Contract
 * Dependencies are passed as the first argument. Runtime arguments follow after
 * the dependency object.
 *
 * @category models
 * @since 0.2.0
 */
export type Injectable<Deps, Args extends unknown[], Return> = (
  deps: Deps,
  ...args: Args
) => Return;

/**
 * Binds dependencies to a function at the application edge and returns the
 * executable version.
 *
 * ## When to Use
 * Use this to keep core functions explicit and testable while still exporting a
 * convenient runtime function from the edge of an app or module.
 *
 * ## AI Usage
 * Do not hide global state inside the injected function. Put required services
 * on the `deps` object so callers and tests can see the contract.
 *
 * @example
 * ```ts
 * import { inject } from "yieldless/di";
 *
 * const greet = inject(
 *   (deps: { prefix: string }, name: string) => `${deps.prefix} ${name}`,
 *   { prefix: "hello" },
 * );
 * ```
 *
 * @category utilities
 * @since 0.2.0
 */
export function inject<Deps, Args extends unknown[], Return>(
  core: Injectable<Deps, Args, Return>,
  deps: Deps,
): (...args: Args) => Return {
  return (...args: Args): Return => core(deps, ...args);
}

/**
 * Lazily initialized singleton created by {@link once}.
 *
 * @category models
 * @since 0.3.0
 */
export interface Once<T> {
  (): T;
  /** Whether the factory has produced a currently cached value. */
  readonly called: boolean;
  /** Discards the cached value so the next call re-runs the factory. */
  reset(): void;
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

/**
 * Wraps a factory so it runs at most once and every caller shares the result.
 *
 * ## Details
 * Works for sync values and promises. Concurrent callers of an async factory
 * share the same in-flight promise. If the factory throws synchronously or the
 * produced promise rejects, the cached value is discarded so the next call
 * retries instead of caching the failure forever.
 *
 * ## When to Use
 * Use for lazy application singletons: database clients, config loading,
 * expensive one-time setup. Combine with {@link inject} to defer wiring until
 * first use.
 *
 * @example
 * ```ts
 * import { once } from "yieldless/di";
 *
 * const getDb = once(() => connect(process.env.DATABASE_URL));
 *
 * const db = await getDb();
 * ```
 *
 * @category utilities
 * @since 0.3.0
 */
export function once<T>(factory: () => T): Once<T> {
  let called = false;
  let value: T | undefined;

  const run = (): T => {
    if (called) {
      return value as T;
    }

    const produced = factory();
    called = true;
    value = produced;

    if (isPromiseLike(produced)) {
      void Promise.resolve(produced).then(undefined, (): void => {
        // Do not cache failed initialization; let the next caller retry.
        if (value === produced) {
          called = false;
          value = undefined;
        }
      });
    }

    return produced;
  };

  Object.defineProperties(run, {
    called: {
      get(): boolean {
        return called;
      },
    },
    reset: {
      value(): void {
        called = false;
        value = undefined;
      },
    },
  });

  return run as Once<T>;
}
