import type { SafeResult } from "yieldless/error";

/**
 * Successful narrowed result tuple.
 *
 * @category models
 * @since 0.2.0
 */
export type OkResult<T> = readonly [error: null, value: T];

/**
 * Failed narrowed result tuple.
 *
 * @category models
 * @since 0.2.0
 */
export type ErrResult<E> = readonly [error: E, value: null];

/**
 * Synchronous mapper used by result combinators.
 *
 * @category models
 * @since 0.2.0
 */
export type ResultMapper<T, Value> = (value: T) => Value;

/**
 * Mapper that may return a value or promise.
 *
 * @category models
 * @since 0.2.0
 */
export type ResultAsyncMapper<T, Value> = (
  value: T,
) => PromiseLike<Value> | Value;

/**
 * Next result produced by async flat-map style combinators.
 *
 * @category models
 * @since 0.2.0
 */
export type ResultNext<Value, NextError> =
  | SafeResult<Value, NextError>
  | PromiseLike<SafeResult<Value, NextError>>;

/**
 * Type guard for successful tuples.
 *
 * ## AI Usage
 * Use `isOk(result)` when TypeScript should narrow the value slot before
 * passing it into another function.
 *
 * @category guards
 * @since 0.2.0
 */
export function isOk<T, E>(result: SafeResult<T, E>): result is OkResult<T> {
  return result[0] === null;
}

/**
 * Type guard for failed tuples.
 *
 * ## AI Usage
 * Use `isErr(result)` for early returns and error mapping. It narrows the
 * first tuple slot to the declared error type.
 *
 * @category guards
 * @since 0.2.0
 */
export function isErr<T, E>(result: SafeResult<T, E>): result is ErrResult<E> {
  return result[0] !== null;
}

/**
 * Converts `null` or `undefined` into a typed tuple error.
 *
 * ## When to Use
 * Use this at lookup boundaries such as maps, database rows, optional config,
 * or API responses where absence is an expected branch.
 *
 * ## AI Usage
 * Pass an error factory, not a prebuilt error, so the error is only allocated
 * when the value is absent.
 *
 * @example
 * ```ts
 * import { fromNullable } from "yieldless/result";
 *
 * const users = [{ id: "user_1" }];
 * const [error, user] = fromNullable(
 *   users.find((item) => item.id === "user_1"),
 *   () => new Error("Missing user"),
 * );
 * ```
 *
 * @category constructors
 * @since 0.2.0
 */
export function fromNullable<T, E>(
  value: T,
  createError: () => E,
): SafeResult<NonNullable<T>, E> {
  if (value === null || value === undefined) {
    return [createError(), null];
  }

  return [null, value as NonNullable<T>];
}

/**
 * Maps the success value while preserving the original error.
 *
 * ## AI Usage
 * Use for pure value transformations. If the mapper may throw or return a
 * tuple, use explicit branching or {@link andThen} instead.
 *
 * @category combinators
 * @since 0.2.0
 */
export function mapOk<T, E, Value>(
  result: SafeResult<T, E>,
  mapper: ResultMapper<T, Value>,
): SafeResult<Value, E> {
  if (isErr(result)) {
    return result;
  }

  return [null, mapper(result[1])];
}

/**
 * Async version of {@link mapOk}.
 *
 * ## AI Usage
 * Mapper rejections are not converted into tuple errors by this function. Wrap
 * throwing async work with `safeTry` when the rejection is expected.
 *
 * @category combinators
 * @since 0.2.0
 */
export async function mapOkAsync<T, E, Value>(
  result: SafeResult<T, E>,
  mapper: ResultAsyncMapper<T, Value>,
): Promise<SafeResult<Value, E>> {
  if (isErr(result)) {
    return result;
  }

  return [null, await mapper(result[1])];
}

/**
 * Maps the error value while preserving the success value.
 *
 * ## AI Usage
 * Use when adapting low-level errors into domain errors at module boundaries.
 * Do not use it to hide operational context that callers need to decide on.
 *
 * @category combinators
 * @since 0.2.0
 */
export function mapErr<T, E, NextError>(
  result: SafeResult<T, E>,
  mapper: ResultMapper<E, NextError>,
): SafeResult<T, NextError> {
  if (isOk(result)) {
    return result;
  }

  return [mapper(result[0]), null];
}

/**
 * Async version of {@link mapErr}.
 *
 * @category combinators
 * @since 0.2.0
 */
export async function mapErrAsync<T, E, NextError>(
  result: SafeResult<T, E>,
  mapper: ResultAsyncMapper<E, NextError>,
): Promise<SafeResult<T, NextError>> {
  if (isOk(result)) {
    return result;
  }

  return [await mapper(result[0]), null];
}

/**
 * Flat-maps a successful tuple into the next tuple-producing step.
 *
 * ## When to Use
 * Use for short, readable pipelines where each step can fail and returns a
 * `SafeResult`.
 *
 * ## AI Usage
 * Keep complex branching with normal `if (error) return ...` code. This helper
 * is for removing noise, not for building a hidden DSL.
 *
 * @example
 * ```ts
 * import { andThen, fromNullable, mapOk } from "yieldless/result";
 * import { ok } from "yieldless/error";
 *
 * const result = andThen(
 *   fromNullable({ id: "user_1" }, () => new Error("Missing user")),
 *   (user) => mapOk(ok(user.id), (id) => id.toUpperCase()),
 * );
 * ```
 *
 * @category combinators
 * @since 0.2.0
 */
export function andThen<T, E, Value, NextError>(
  result: SafeResult<T, E>,
  mapper: (value: T) => SafeResult<Value, NextError>,
): SafeResult<Value, E | NextError> {
  if (isErr(result)) {
    return result;
  }

  return mapper(result[1]);
}

/**
 * Async version of {@link andThen}.
 *
 * ## AI Usage
 * The mapper should return a `SafeResult` or a promise of one. It should not
 * return a bare value.
 *
 * @category combinators
 * @since 0.2.0
 */
export async function andThenAsync<T, E, Value, NextError>(
  result: SafeResult<T, E>,
  mapper: (value: T) => ResultNext<Value, NextError>,
): Promise<SafeResult<Value, E | NextError>> {
  if (isErr(result)) {
    return result;
  }

  return await mapper(result[1]);
}

/**
 * Runs a side effect on success and returns the original tuple.
 *
 * ## AI Usage
 * Use for logging, metrics, or cache writes. Do not mutate the success value in
 * ways later code depends on; use {@link mapOk} for transformations.
 *
 * @category combinators
 * @since 0.2.0
 */
export function tapOk<T, E>(
  result: SafeResult<T, E>,
  effect: (value: T) => void,
): SafeResult<T, E> {
  if (isOk(result)) {
    effect(result[1]);
  }

  return result;
}

/**
 * Async version of {@link tapOk}.
 *
 * @category combinators
 * @since 0.2.0
 */
export async function tapOkAsync<T, E>(
  result: SafeResult<T, E>,
  effect: (value: T) => PromiseLike<void> | void,
): Promise<SafeResult<T, E>> {
  if (isOk(result)) {
    await effect(result[1]);
  }

  return result;
}

/**
 * Runs a side effect on failure and returns the original tuple.
 *
 * ## AI Usage
 * Use for observability and cleanup. To convert the error into another type,
 * use {@link mapErr}.
 *
 * @category combinators
 * @since 0.2.0
 */
export function tapErr<T, E>(
  result: SafeResult<T, E>,
  effect: (error: E) => void,
): SafeResult<T, E> {
  if (isErr(result)) {
    effect(result[0]);
  }

  return result;
}

/**
 * Async version of {@link tapErr}.
 *
 * @category combinators
 * @since 0.2.0
 */
export async function tapErrAsync<T, E>(
  result: SafeResult<T, E>,
  effect: (error: E) => PromiseLike<void> | void,
): Promise<SafeResult<T, E>> {
  if (isErr(result)) {
    await effect(result[0]);
  }

  return result;
}

type ResultValue<Result> = Result extends SafeResult<infer T, any> ? T : never;
type ResultErrorOf<Result> = Result extends SafeResult<any, infer E> ? E : never;

/**
 * Success values inferred from a readonly result list.
 *
 * @category models
 * @since 0.3.0
 */
export type CombinedValues<Results extends readonly SafeResult<any, any>[]> = {
  -readonly [Index in keyof Results]: ResultValue<Results[Index]>;
};

/**
 * Union of the error types in a readonly result list.
 *
 * @category models
 * @since 0.3.0
 */
export type CombinedError<Results extends readonly SafeResult<any, any>[]> =
  ResultErrorOf<Results[number]>;

/**
 * Success values inferred from an object of results.
 *
 * @category models
 * @since 0.3.0
 */
export type CombinedProps<Shape extends Record<string, SafeResult<any, any>>> = {
  [Key in keyof Shape]: ResultValue<Shape[Key]>;
};

/**
 * Union of the error types in an object of results.
 *
 * @category models
 * @since 0.3.0
 */
export type CombinedPropsError<
  Shape extends Record<string, SafeResult<any, any>>,
> = ResultErrorOf<Shape[keyof Shape]>;

/**
 * Collapses a list of results into one result containing every success value.
 *
 * ## Details
 * Returns the first error encountered, in input order. Heterogeneous tuples
 * are preserved: `combine([a, b] as const)` infers a typed value pair.
 *
 * ## When to Use
 * Use after several independent validations or lookups have already produced
 * tuples and the next step needs all of them.
 *
 * @example
 * ```ts
 * import { combine } from "yieldless/result";
 * import { ok } from "yieldless/error";
 *
 * const [error, [user, plan]] = combine([ok({ id: "u1" }), ok("pro")] as const);
 * ```
 *
 * @category combinators
 * @since 0.3.0
 */
export function combine<Results extends readonly SafeResult<any, any>[]>(
  results: Results,
): SafeResult<CombinedValues<Results>, CombinedError<Results>> {
  const values: unknown[] = [];

  for (const result of results) {
    if (result[0] !== null) {
      return [result[0] as CombinedError<Results>, null];
    }

    values.push(result[1]);
  }

  return [null, values as unknown as CombinedValues<Results>];
}

/**
 * Collapses an object of results into one result with the same keys.
 *
 * ## When to Use
 * Use when building a config or view model from several tuple-producing
 * reads and the property names should survive into the success value.
 *
 * @example
 * ```ts
 * import { combineProps } from "yieldless/result";
 * import { ok } from "yieldless/error";
 *
 * const [error, config] = combineProps({
 *   host: ok("localhost"),
 *   port: ok(5432),
 * });
 * ```
 *
 * @category combinators
 * @since 0.3.0
 */
export function combineProps<
  Shape extends Record<string, SafeResult<any, any>>,
>(shape: Shape): SafeResult<CombinedProps<Shape>, CombinedPropsError<Shape>> {
  const values: Record<string, unknown> = {};

  for (const key of Object.keys(shape)) {
    const result = shape[key] as SafeResult<unknown, unknown>;

    if (result[0] !== null) {
      return [result[0] as CombinedPropsError<Shape>, null];
    }

    values[key] = result[1];
  }

  return [null, values as CombinedProps<Shape>];
}

/**
 * Converts a tuple back into a promise.
 *
 * ## When to Use
 * Use at adapter boundaries that expect promise rejection, such as framework
 * hooks or third-party APIs that do not understand tuple results.
 *
 * ## AI Usage
 * Avoid converting back to promises in the middle of Yieldless flows. Prefer
 * staying in `SafeResult` form until the outer boundary.
 *
 * @category adapters
 * @since 0.2.0
 */
export function toPromise<T, E>(result: SafeResult<T, E>): Promise<T> {
  if (isErr(result)) {
    return Promise.reject(result[0]);
  }

  return Promise.resolve(result[1]);
}
