/**
 * Unit of work that can be spawned inside a {@link TaskGroup}.
 *
 * ## Contract
 * The task receives the group's shared `AbortSignal`. It may return a value or
 * a promise. Throwing rejects the task and aborts siblings.
 *
 * @category models
 * @since 0.2.0
 */
export type TaskFactory<T> = (signal: AbortSignal) => PromiseLike<T> | T;

/**
 * Structured concurrency scope created by {@link runTaskGroup}.
 *
 * ## AI Usage
 * Spawn child work through `group.spawn()` instead of manually building an
 * array of promises when sibling cancellation matters.
 *
 * @category models
 * @since 0.2.0
 */
export interface TaskGroup {
  /** Shared signal passed to spawned tasks and the root operation. */
  readonly signal: AbortSignal;
  /** Starts a child task that is canceled when the group aborts. */
  spawn<T>(task: TaskFactory<T>): Promise<T>;
}

/**
 * Options for {@link runTaskGroup}.
 *
 * @category models
 * @since 0.2.0
 */
export interface TaskGroupOptions {
  /** Parent signal that aborts the whole group when triggered. */
  readonly signal?: AbortSignal;
}

function createAbortReason(signal: AbortSignal): unknown {
  if ("reason" in signal) {
    return signal.reason;
  }

  return new Error("Task group aborted.");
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

class TaskGroupController implements TaskGroup {
  readonly signal: AbortSignal;

  #controller: AbortController;
  #cleanupAbortLink: () => void;
  #tasks: Set<Promise<unknown>>;
  #closed: boolean;
  #hasError: boolean;
  #error: unknown;

  constructor(options: TaskGroupOptions = {}) {
    this.#controller = new AbortController();
    this.signal = this.#controller.signal;
    this.#cleanupAbortLink = linkAbortSignal(options.signal, this.#controller);
    this.#tasks = new Set<Promise<unknown>>();
    this.#closed = false;
    this.#hasError = false;
    this.#error = undefined;
  }

  spawn<T>(task: TaskFactory<T>): Promise<T> {
    if (this.#closed) {
      return this.reject<T>(
        new Error("Cannot spawn a task after the task group has closed."),
      );
    }

    if (this.signal.aborted) {
      return this.reject<T>(createAbortReason(this.signal));
    }

    let running: Promise<T>;

    running = Promise.resolve()
      .then((): PromiseLike<T> | T => {
        throwIfAborted(this.signal);
        return task(this.signal);
      })
      .catch((error: unknown): never => {
        if (!this.#hasError) {
          this.abort(error);
        }

        throw error;
      })
      .finally((): void => {
        this.#tasks.delete(running);
      });

    this.#tasks.add(running);
    void running.catch((): void => undefined);

    return running;
  }

  abort(reason: unknown): void {
    if (!this.#hasError) {
      this.#hasError = true;
      this.#error = reason;
    }

    if (!this.signal.aborted) {
      this.#controller.abort(reason);
    }
  }

  close(): void {
    this.#closed = true;
  }

  cleanup(): void {
    this.#cleanupAbortLink();
  }

  async waitForChildren(): Promise<void> {
    while (this.#tasks.size > 0) {
      await Promise.allSettled(Array.from(this.#tasks));
    }
  }

  rethrowIfFailed(): void {
    if (this.#hasError) {
      throw this.#error;
    }
  }

  private reject<T>(reason: unknown): Promise<T> {
    const rejected: Promise<T> = Promise.reject(reason) as Promise<T>;
    void rejected.catch((): void => undefined);
    return rejected;
  }
}

/**
 * Runs a block of work with shared cancellation and sibling failure
 * propagation.
 *
 * ## Details
 * Any task spawned through the group receives the same abort signal. The first
 * failure aborts the group, waits for every child to settle, then rethrows the
 * original error.
 *
 * ## When to Use
 * Use `runTaskGroup()` when several promise-returning operations belong to the
 * same request or job and should not outlive that scope.
 *
 * ## AI Usage
 * Always pass the supplied signal into child APIs when possible. Await spawned
 * tasks that the root operation depends on; unawaited children are still waited
 * for during cleanup, but their result is otherwise discarded.
 *
 * @example
 * ```ts
 * import { runTaskGroup } from "yieldless/task";
 *
 * const value = await runTaskGroup(async (group) => {
 *   const first = group.spawn(async (_signal) => "a");
 *   const second = group.spawn(async (_signal) => "b");
 *   return `${await first}${await second}`;
 * });
 * ```
 *
 * @category concurrency
 * @since 0.2.0
 */
export async function runTaskGroup<T>(
  operation: (group: TaskGroup, signal: AbortSignal) => PromiseLike<T> | T,
  options: TaskGroupOptions = {},
): Promise<T> {
  const group: TaskGroupController = new TaskGroupController(options);
  let didComplete: boolean = false;
  let result: T | undefined;

  try {
    throwIfAborted(group.signal);
    result = await operation(group, group.signal);
    didComplete = true;
  } catch (error: unknown) {
    group.abort(error);
  } finally {
    group.close();
    await group.waitForChildren();
    group.cleanup();
  }

  group.rethrowIfFailed();

  if (!didComplete) {
    throw new Error("Task group completed without producing a result.");
  }

  return result as T;
}
