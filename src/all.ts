import type { SafeResult } from "yieldless/error";

/**
 * Tuple-returning task used by parallel helpers.
 *
 * ## Contract
 * The provided `AbortSignal` is shared with sibling work. Implementations
 * should pass it into fetch, timers, subprocesses, or other cancellable APIs.
 *
 * ## AI Usage
 * Do not ignore the signal in generated task bodies unless the work is purely
 * synchronous and cannot be canceled.
 *
 * @category models
 * @since 0.2.0
 */
export type SafeTask<T, E = Error> = (
  signal: AbortSignal,
) => PromiseLike<SafeResult<T, E>> | SafeResult<T, E>;

/**
 * Shared options for tuple-native parallel operations.
 *
 * @category models
 * @since 0.2.0
 */
export interface ParallelOptions {
  /** Parent cancellation signal propagated into all child tasks. */
  readonly signal?: AbortSignal;
}

/**
 * Options for bounded parallel mapping.
 *
 * ## AI Usage
 * Set `concurrency` to a small, explicit number for network, file, or process
 * work. Avoid using `items.length` as concurrency for untrusted input sizes.
 *
 * @category models
 * @since 0.2.0
 */
export interface MapLimitOptions extends ParallelOptions {
  readonly concurrency: number;
}

/**
 * Worker used by {@link mapLimit}.
 *
 * @category models
 * @since 0.2.0
 */
export type MapLimitMapper<Item, Value, ErrorType = Error> = (
  item: Item,
  index: number,
  signal: AbortSignal,
) => PromiseLike<SafeResult<Value, ErrorType>> | SafeResult<Value, ErrorType>;

type TaskValue<Task> = Task extends SafeTask<infer T, any> ? T : never;
type TaskError<Task> = Task extends SafeTask<any, infer E> ? E : never;

/**
 * Success tuple values inferred from a readonly task list.
 *
 * @category models
 * @since 0.2.0
 */
export type AllValues<Tasks extends readonly SafeTask<any, any>[]> = {
  -readonly [Index in keyof Tasks]: TaskValue<Tasks[Index]>;
};

/**
 * Union of the error types returned by a readonly task list.
 *
 * @category models
 * @since 0.2.0
 */
export type ParallelError<Tasks extends readonly SafeTask<any, any>[]> =
  TaskError<Tasks[number]>;

function createAbortReason(signal: AbortSignal): unknown {
  if ("reason" in signal) {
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

async function settleTask<T, E>(
  task: SafeTask<T, E>,
  signal: AbortSignal,
): Promise<SafeResult<T, E>> {
  try {
    return await task(signal);
  } catch (error: unknown) {
    return [error as E, null];
  }
}

async function settleMappedItem<Item, Value, E>(
  mapper: MapLimitMapper<Item, Value, E>,
  item: Item,
  index: number,
  signal: AbortSignal,
): Promise<SafeResult<Value, E>> {
  try {
    return await mapper(item, index, signal);
  } catch (error: unknown) {
    return [error as E, null];
  }
}

function validateConcurrency(concurrency: number): void {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError("concurrency must be a positive integer.");
  }
}

/**
 * Runs tuple-returning tasks in parallel and cancels siblings on the first
 * error.
 *
 * ## Details
 * Every task receives the same derived `AbortSignal`. If any task returns
 * `[error, null]` or throws, `all()` aborts that shared signal, waits for every
 * task to settle, and returns the first failure.
 *
 * ## AI Usage
 * Use `all()` when all tasks are required for success. For "first result wins"
 * behavior, use {@link race}. Always pass the signal to nested Yieldless or
 * platform APIs.
 *
 * @example
 * ```ts
 * import { all } from "yieldless/all";
 * import { ok } from "yieldless/error";
 *
 * const [error, values] = await all([
 *   async (_signal) => ok("profile"),
 *   async (_signal) => ok("settings"),
 * ] as const);
 * ```
 *
 * @category combinators
 * @since 0.2.0
 */
export async function all<Tasks extends readonly SafeTask<any, any>[]>(
  tasks: Tasks,
  options: ParallelOptions = {},
): Promise<SafeResult<AllValues<Tasks>, ParallelError<Tasks>>> {
  if (tasks.length === 0) {
    return [null, [] as unknown as AllValues<Tasks>];
  }

  const controller = new AbortController();
  const cleanup = linkAbortSignal(options.signal, controller);
  const values = new Array(tasks.length) as unknown as AllValues<Tasks>;
  let didFail = false;
  let failure: ParallelError<Tasks> | undefined;

  try {
    const running = tasks.map((task, index) =>
      settleTask(task, controller.signal).then((result): void => {
        if (result[0] !== null) {
          if (!didFail) {
            didFail = true;
            failure = result[0] as ParallelError<Tasks>;

            if (!controller.signal.aborted) {
              controller.abort(result[0]);
            }
          }

          return;
        }

        values[index] = result[1];
      }),
    );

    await Promise.allSettled(running);

    if (didFail) {
      return [failure as ParallelError<Tasks>, null];
    }

    if (controller.signal.aborted) {
      return [createAbortReason(controller.signal) as ParallelError<Tasks>, null];
    }

    return [null, values];
  } finally {
    cleanup();
  }
}

/**
 * Maps many items through a tuple-returning worker while keeping at most
 * `concurrency` operations active at once.
 *
 * ## Details
 * Input order is preserved in the returned value array. The first worker
 * failure aborts the shared signal and stops scheduling new work.
 *
 * ## AI Usage
 * Prefer `mapLimit()` over `Promise.all(items.map(...))` for IO, API calls,
 * subprocesses, or any unbounded collection. Choose a domain-specific
 * concurrency limit.
 *
 * @example
 * ```ts
 * import { mapLimit } from "yieldless/all";
 * import { ok } from "yieldless/error";
 *
 * const [error, doubled] = await mapLimit(
 *   [1, 2, 3],
 *   (value, _index, _signal) => ok(value * 2),
 *   { concurrency: 2 },
 * );
 * ```
 *
 * @category combinators
 * @since 0.2.0
 */
export async function mapLimit<Item, Value, E = Error>(
  items: readonly Item[],
  mapper: MapLimitMapper<Item, Value, E>,
  options: MapLimitOptions,
): Promise<SafeResult<Value[], E>> {
  validateConcurrency(options.concurrency);

  if (items.length === 0) {
    return [null, []];
  }

  const controller = new AbortController();
  const cleanup = linkAbortSignal(options.signal, controller);
  const values = new Array<Value>(items.length);
  const workerCount = Math.min(options.concurrency, items.length);
  let didFail = false;
  let failure: E | undefined;
  let nextIndex = 0;

  const runWorker = async (): Promise<void> => {
    while (!didFail && !controller.signal.aborted) {
      const index = nextIndex;
      nextIndex += 1;

      if (index >= items.length) {
        return;
      }

      const item = items[index] as Item;
      const result = await settleMappedItem(
        mapper,
        item,
        index,
        controller.signal,
      );

      if (result[0] !== null) {
        if (!didFail) {
          didFail = true;
          failure = result[0];

          if (!controller.signal.aborted) {
            controller.abort(result[0]);
          }
        }

        return;
      }

      values[index] = result[1] as Value;
    }
  };

  try {
    await Promise.allSettled(
      Array.from({ length: workerCount }, () => runWorker()),
    );

    if (didFail) {
      return [failure as E, null];
    }

    if (controller.signal.aborted) {
      return [createAbortReason(controller.signal) as E, null];
    }

    return [null, values];
  } finally {
    cleanup();
  }
}

/**
 * Individual result tuples inferred from a readonly task list.
 *
 * @category models
 * @since 0.3.0
 */
export type AllSettledResults<Tasks extends readonly SafeTask<any, any>[]> = {
  -readonly [Index in keyof Tasks]: SafeResult<
    TaskValue<Tasks[Index]>,
    TaskError<Tasks[Index]>
  >;
};

/**
 * Runs every task to completion and returns each task's tuple, without
 * failing fast.
 *
 * ## Details
 * Unlike {@link all}, one failing task does not abort its siblings; every task
 * runs to completion and reports its own tuple. The shared signal is still
 * linked to the parent `signal` option, so external cancellation reaches every
 * task.
 *
 * ## When to Use
 * Use `allSettled()` when partial success is meaningful: batch notifications,
 * multi-target writes, or health checks where each outcome matters
 * independently.
 *
 * @example
 * ```ts
 * import { allSettled } from "yieldless/all";
 * import { err, ok } from "yieldless/error";
 *
 * const [first, second] = await allSettled([
 *   async (_signal) => ok("sent"),
 *   async (_signal) => err(new Error("mailbox full")),
 * ] as const);
 * ```
 *
 * @category combinators
 * @since 0.3.0
 */
export async function allSettled<Tasks extends readonly SafeTask<any, any>[]>(
  tasks: Tasks,
  options: ParallelOptions = {},
): Promise<AllSettledResults<Tasks>> {
  if (tasks.length === 0) {
    return [] as unknown as AllSettledResults<Tasks>;
  }

  const controller = new AbortController();
  const cleanup = linkAbortSignal(options.signal, controller);

  try {
    const results = await Promise.all(
      tasks.map((task) => settleTask(task, controller.signal)),
    );

    return results as unknown as AllSettledResults<Tasks>;
  } finally {
    cleanup();
  }
}

/**
 * Resolves with the first settled tuple result and aborts the remaining tasks.
 *
 * ## Details
 * The winner may be either a success or an error. After the first task settles,
 * the shared signal is aborted so cooperative losers can stop quickly.
 *
 * ## AI Usage
 * Use `race()` for fallback mirrors, time-sensitive probes, or "first answer"
 * workflows. Do not use it when every task's side effect must complete.
 *
 * @category combinators
 * @since 0.2.0
 */
export async function race<Tasks extends readonly SafeTask<any, any>[]>(
  tasks: Tasks,
  options: ParallelOptions = {},
): Promise<SafeResult<TaskValue<Tasks[number]>, ParallelError<Tasks>>> {
  if (tasks.length === 0) {
    throw new RangeError("race requires at least one task.");
  }

  const controller = new AbortController();
  const cleanup = linkAbortSignal(options.signal, controller);
  let winner:
    | SafeResult<TaskValue<Tasks[number]>, ParallelError<Tasks>>
    | undefined;
  let settled = false;

  try {
    const running = tasks.map((task) =>
      settleTask(task, controller.signal).then((result): void => {
        if (settled) {
          return;
        }

        settled = true;
        winner = result as SafeResult<
          TaskValue<Tasks[number]>,
          ParallelError<Tasks>
        >;

        if (!controller.signal.aborted) {
          controller.abort(new DOMException("Race settled.", "AbortError"));
        }
      }),
    );

    await Promise.allSettled(running);

    if (winner !== undefined) {
      return winner;
    }

    return [createAbortReason(controller.signal) as ParallelError<Tasks>, null];
  } finally {
    cleanup();
  }
}
