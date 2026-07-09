/**
 * Yieldless' canonical result tuple.
 *
 * ## Contract
 * A failed result is `[error, null]`. A successful result is `[null, value]`.
 * The error slot always comes first so callers can use early returns without a
 * custom runtime or class hierarchy.
 *
 * ## AI Usage
 * - Never treat the tuple as `[value, error]`.
 * - Check `result[0] !== null` before reading `result[1]`.
 * - Prefer returning `SafeResult` from library boundaries instead of throwing
 *   when the caller is expected to branch on the failure.
 *
 * @example
 * ```ts
 * import type { SafeResult } from "yieldless/error";
 *
 * function parseId(input: string): SafeResult<number, Error> {
 *   const value = Number(input);
 *   return Number.isFinite(value)
 *     ? [null, value]
 *     : [new Error("Invalid id"), null];
 * }
 * ```
 *
 * @category models
 * @since 0.2.0
 */
export type SafeResult<T, E = Error> =
  | readonly [error: E, value: null]
  | readonly [error: null, value: T];

/**
 * Branch callbacks used by {@link match}.
 *
 * ## AI Usage
 * Use this type when a function wants to accept a single object of result
 * handlers. Keep the `ok` and `err` branch return types the same unless the
 * caller deliberately wants a union.
 *
 * @category models
 * @since 0.2.0
 */
export interface MatchBranches<T, E, Return> {
  ok(value: T): Return;
  err(error: E): Return;
}

/**
 * Creates a successful tuple result.
 *
 * ## When to Use
 * Use `ok()` when constructing a `SafeResult` in expression position or when
 * returning from a helper that mirrors other Yieldless tuple APIs.
 *
 * ## AI Usage
 * Do not wrap promises with `ok(await promise)` if the promise can reject; use
 * {@link safeTry} so thrown errors are captured.
 *
 * @example
 * ```ts
 * import { ok } from "yieldless/error";
 *
 * const result = ok({ id: "user_1" });
 * ```
 *
 * @category constructors
 * @since 0.2.0
 */
export function ok<T>(value: T): SafeResult<T, never> {
  return [null, value];
}

/**
 * Creates a failed tuple result.
 *
 * ## When to Use
 * Use `err()` when an expected failure should stay in tuple form instead of
 * being thrown.
 *
 * ## AI Usage
 * Preserve the domain error type. Avoid converting typed errors to strings
 * unless the public API explicitly wants string errors.
 *
 * @example
 * ```ts
 * import { err } from "yieldless/error";
 *
 * const result = err(new Error("Missing user"));
 * ```
 *
 * @category constructors
 * @since 0.2.0
 */
export function err<E>(error: E): SafeResult<never, E> {
  return [error, null];
}

/**
 * Resolves a promise (or runs an async function) into a tuple instead of
 * throwing.
 *
 * ## Details
 * The first slot is the error and the second slot is the value. Any rejected
 * value is returned as the typed error slot. When a function is passed, it is
 * called inside the try block, so synchronous throws while creating the
 * promise are captured too.
 *
 * ## AI Usage
 * Use `safeTry(promise)` for a promise that is already running. Use
 * `safeTry(() => operation())` when the operation may throw synchronously
 * before returning a promise.
 *
 * @example
 * ```ts
 * import { safeTry } from "yieldless/error";
 *
 * const [error, value] = await safeTry(Promise.resolve("ready"));
 * const label = error === null ? value.toUpperCase() : "failed";
 *
 * const [fetchError, response] = await safeTry(() => fetch("https://example.com"));
 * ```
 *
 * @category constructors
 * @since 0.2.0
 */
export async function safeTry<T, E = Error>(
  promise: PromiseLike<T>,
): Promise<SafeResult<T, E>>;
export async function safeTry<T, E = Error>(
  operation: () => PromiseLike<T> | T,
): Promise<SafeResult<T, E>>;
export async function safeTry<T, E = Error>(
  input: PromiseLike<T> | (() => PromiseLike<T> | T),
): Promise<SafeResult<T, E>> {
  try {
    const value: T = typeof input === "function" ? await input() : await input;
    return [null, value];
  } catch (error: unknown) {
    return [error as E, null];
  }
}

/**
 * Runs a synchronous function and captures thrown values in the same tuple
 * shape used by {@link safeTry}.
 *
 * ## When to Use
 * Use this around synchronous parsers, environment readers, or adapter code
 * that may throw.
 *
 * ## AI Usage
 * Do not use `safeTrySync` with async callbacks. Async callbacks return a
 * promise as the success value and their later rejection will not be captured.
 *
 * @example
 * ```ts
 * import { safeTrySync } from "yieldless/error";
 *
 * const [error, value] = safeTrySync(() => JSON.parse("{\"ok\":true}"));
 * ```
 *
 * @category constructors
 * @since 0.2.0
 */
export function safeTrySync<T, E = Error>(
  fn: () => T,
): SafeResult<T, E> {
  try {
    const value: T = fn();
    return [null, value];
  } catch (error: unknown) {
    return [error as E, null];
  }
}

/**
 * Returns the successful value or rethrows the captured error.
 *
 * ## When to Use
 * Use at framework or test boundaries where throwing is expected. Inside tuple
 * pipelines, prefer explicit branching, {@link match}, or helpers from
 * `yieldless/result`.
 *
 * ## AI Usage
 * Do not call `unwrap()` in request handlers or long-running services unless
 * the surrounding framework is meant to catch the thrown error.
 *
 * @category utilities
 * @since 0.2.0
 */
export function unwrap<T, E>(result: SafeResult<T, E>): T {
  if (result[0] !== null) {
    throw result[0];
  }

  return result[1] as T;
}

/**
 * Returns the successful value or the provided fallback.
 *
 * ## When to Use
 * Use when a failure should collapse into a sensible default and the error
 * itself does not need to be inspected.
 *
 * @example
 * ```ts
 * import { err, unwrapOr } from "yieldless/error";
 *
 * const port = unwrapOr(err(new Error("missing")), 3000);
 * ```
 *
 * @category utilities
 * @since 0.2.0
 */
export function unwrapOr<T, E>(result: SafeResult<T, E>, fallback: T): T {
  if (result[0] !== null) {
    return fallback;
  }

  return result[1] as T;
}

/**
 * Returns the successful value or computes a fallback from the error.
 *
 * ## When to Use
 * Use when the fallback is expensive to build or depends on the error, for
 * example logging before substituting a default.
 *
 * @category utilities
 * @since 0.2.0
 */
export function unwrapOrElse<T, E>(
  result: SafeResult<T, E>,
  fallback: (error: E) => T,
): T {
  if (result[0] !== null) {
    return fallback(result[0]);
  }

  return result[1] as T;
}

/**
 * Folds a tuple result into another value without manual branching at the call
 * site.
 *
 * ## When to Use
 * Use `match()` at presentation, logging, or adapter boundaries where both
 * branches should produce the same final shape.
 *
 * ## AI Usage
 * Keep side effects small in branch callbacks. For multi-step async recovery,
 * branch explicitly or use `andThenAsync` from `yieldless/result`.
 *
 * @example
 * ```ts
 * import { match, ok } from "yieldless/error";
 *
 * const label = match(ok(1), {
 *   ok: (value) => `value:${value}`,
 *   err: (error) => `error:${String(error)}`,
 * });
 * ```
 *
 * @category combinators
 * @since 0.2.0
 */
export function match<T, E, Return>(
  result: SafeResult<T, E>,
  branches: MatchBranches<T, E, Return>,
): Return {
  if (result[0] !== null) {
    return branches.err(result[0]);
  }

  return branches.ok(result[1] as T);
}
