import type { SafeResult } from "yieldless/error";

/**
 * Successful `safeParse`-style schema result.
 *
 * @category models
 * @since 0.2.0
 */
export interface SafeParseSuccess<T> {
  readonly success: true;
  readonly data: T;
}

/**
 * Failed `safeParse`-style schema result.
 *
 * @category models
 * @since 0.2.0
 */
export interface SafeParseFailure<E> {
  readonly success: false;
  readonly error: E;
}

/**
 * Result shape returned by schema libraries such as Zod.
 *
 * @category models
 * @since 0.2.0
 */
export type SafeParseResult<T, E> =
  | SafeParseSuccess<T>
  | SafeParseFailure<E>;

/**
 * Synchronous schema with a non-throwing `safeParse` method.
 *
 * @category models
 * @since 0.2.0
 */
export interface SafeParseSchema<T, E = Error> {
  safeParse(input: unknown): SafeParseResult<T, E>;
}

/**
 * Async schema with a non-throwing `safeParseAsync` method.
 *
 * @category models
 * @since 0.2.0
 */
export interface SafeParseAsyncSchema<T, E = Error> {
  safeParseAsync(input: unknown): PromiseLike<SafeParseResult<T, E>>;
}

/**
 * Synchronous schema with a throwing `parse` method.
 *
 * @category models
 * @since 0.2.0
 */
export interface ParseSchema<T> {
  parse(input: unknown): T;
}

/**
 * Async schema with a rejecting `parseAsync` method.
 *
 * @category models
 * @since 0.2.0
 */
export interface ParseAsyncSchema<T> {
  parseAsync(input: unknown): PromiseLike<T>;
}

type SyncSchema<T, E> = SafeParseSchema<T, E> | ParseSchema<T>;
type AsyncSchema<T, E> =
  | SyncSchema<T, E>
  | SafeParseAsyncSchema<T, E>
  | ParseAsyncSchema<T>;

function hasSafeParse<T, E>(
  schema: SyncSchema<T, E>,
): schema is SafeParseSchema<T, E> {
  return "safeParse" in schema;
}

function hasSafeParseAsync<T, E>(
  schema: AsyncSchema<T, E>,
): schema is SafeParseAsyncSchema<T, E> {
  return "safeParseAsync" in schema;
}

function hasParseAsync<T, E>(
  schema: AsyncSchema<T, E>,
): schema is ParseAsyncSchema<T> {
  return "parseAsync" in schema;
}

/**
 * Adapts a schema with `safeParse()` or `parse()` into Yieldless tuple
 * results.
 *
 * ## Details
 * `safeParse()` errors are returned as-is. Throwing `parse()` schemas are
 * caught and converted to `[error, null]`.
 *
 * ## AI Usage
 * Use `parseSafe()` after reading untrusted JSON, environment variables, or
 * user input. Keep schema validation at boundaries so inner code can rely on
 * typed data.
 *
 * @example
 * ```ts
 * import { parseSafe } from "yieldless/schema";
 *
 * const schema = { parse: (input: unknown) => String(input) };
 * const [error, value] = parseSafe(schema, 123);
 * ```
 *
 * @category adapters
 * @since 0.2.0
 */
export function parseSafe<T, E = Error>(
  schema: SyncSchema<T, E>,
  input: unknown,
): SafeResult<T, E> {
  if (hasSafeParse(schema)) {
    const result = schema.safeParse(input);
    return result.success ? [null, result.data] : [result.error, null];
  }

  try {
    return [null, schema.parse(input)];
  } catch (error: unknown) {
    return [error as E, null];
  }
}

/**
 * Async version of {@link parseSafe}. Supports `safeParseAsync()` and
 * `parseAsync()` when the schema provides them.
 *
 * ## AI Usage
 * Use when the schema performs async refinement or lookup work. If the schema
 * is synchronous, `parseAsyncSafe()` still delegates to {@link parseSafe}.
 *
 * @category adapters
 * @since 0.2.0
 */
export async function parseAsyncSafe<T, E = Error>(
  schema: AsyncSchema<T, E>,
  input: unknown,
): Promise<SafeResult<T, E>> {
  if (hasSafeParseAsync(schema)) {
    const result = await schema.safeParseAsync(input);
    return result.success ? [null, result.data] : [result.error, null];
  }

  if (hasParseAsync(schema)) {
    try {
      return [null, await schema.parseAsync(input)];
    } catch (error: unknown) {
      return [error as E, null];
    }
  }

  return parseSafe(schema, input);
}
