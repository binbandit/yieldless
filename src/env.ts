import type {
  ParseAsyncSchema,
  ParseSchema,
  SafeParseAsyncSchema,
  SafeParseSchema,
} from "yieldless/schema";
import { parseAsyncSafe, parseSafe } from "yieldless/schema";
import type { SafeResult } from "yieldless/error";

/**
 * Environment-like key/value source.
 *
 * @category models
 * @since 0.2.0
 */
export type EnvSource = Record<string, string | undefined>;

/**
 * Synchronous schema shape accepted by {@link parseEnvSafe}.
 *
 * @category models
 * @since 0.2.0
 */
export type EnvSchema<T, E = Error> =
  | SafeParseSchema<T, E>
  | ParseSchema<T>;

/**
 * Sync or async schema shape accepted by {@link parseEnvAsyncSafe}.
 *
 * @category models
 * @since 0.2.0
 */
export type EnvAsyncSchema<T, E = Error> =
  | EnvSchema<T, E>
  | SafeParseAsyncSchema<T, E>
  | ParseAsyncSchema<T>;

/**
 * Stable error codes used by {@link EnvVarError}.
 *
 * @category errors
 * @since 0.2.0
 */
export type EnvVarErrorCode = "ERR_ENV_EMPTY" | "ERR_ENV_MISSING";

/**
 * Options for reading a single environment variable.
 *
 * @category models
 * @since 0.2.0
 */
export interface ReadEnvOptions {
  /** Whether an empty string is considered a successful value. */
  readonly allowEmpty?: boolean;
}

/**
 * Error returned by {@link readEnv} and {@link readOptionalEnv}.
 *
 * @category errors
 * @since 0.2.0
 */
export class EnvVarError extends Error {
  readonly code: EnvVarErrorCode;
  readonly key: string;

  constructor(key: string, code: EnvVarErrorCode, message: string) {
    super(message);
    this.name = "EnvVarError";
    this.code = code;
    this.key = key;
  }
}

function getDefaultEnv(): EnvSource {
  return typeof process === "undefined" ? {} : process.env;
}

function isEmpty(value: string, options: ReadEnvOptions): boolean {
  return value.length === 0 && options.allowEmpty !== true;
}

/**
 * Selects a typed subset from an environment source.
 *
 * ## When to Use
 * Use this before schema parsing so config modules only expose the keys they
 * intentionally depend on.
 *
 * ## AI Usage
 * Pass keys as a `const` tuple to preserve literal key names in the return
 * type.
 *
 * @example
 * ```ts
 * import { pickEnv } from "yieldless/env";
 *
 * const picked = pickEnv(process.env, ["DATABASE_URL", "PORT"] as const);
 * ```
 *
 * @category utilities
 * @since 0.2.0
 */
export function pickEnv<Keys extends readonly string[]>(
  source: EnvSource,
  keys: Keys,
): { readonly [Key in Keys[number]]: string | undefined } {
  const picked: Partial<Record<Keys[number], string | undefined>> = {};

  for (const key of keys) {
    picked[key as Keys[number]] = source[key];
  }

  return picked as { readonly [Key in Keys[number]]: string | undefined };
}

/**
 * Reads a required environment variable into a tuple.
 *
 * ## AI Usage
 * Use this for individual config reads. For application startup config, prefer
 * schema-level validation with {@link parseEnvSafe} so all fields are checked in
 * one place.
 *
 * @category utilities
 * @since 0.2.0
 */
export function readEnv(
  source: EnvSource,
  key: string,
  options: ReadEnvOptions = {},
): SafeResult<string, EnvVarError> {
  const value = source[key];

  if (value === undefined) {
    return [
      new EnvVarError(key, "ERR_ENV_MISSING", `Missing environment variable: ${key}.`),
      null,
    ];
  }

  if (isEmpty(value, options)) {
    return [
      new EnvVarError(key, "ERR_ENV_EMPTY", `Environment variable is empty: ${key}.`),
      null,
    ];
  }

  return [null, value];
}

/**
 * Reads an optional environment variable into a tuple.
 *
 * ## Details
 * Missing variables return `[null, undefined]`. Empty strings still fail unless
 * `allowEmpty` is true.
 *
 * @category utilities
 * @since 0.2.0
 */
export function readOptionalEnv(
  source: EnvSource,
  key: string,
  options: ReadEnvOptions = {},
): SafeResult<string | undefined, EnvVarError> {
  const value = source[key];

  if (value === undefined) {
    return [null, undefined];
  }

  if (isEmpty(value, options)) {
    return [
      new EnvVarError(key, "ERR_ENV_EMPTY", `Environment variable is empty: ${key}.`),
      null,
    ];
  }

  return [null, value];
}

/**
 * Parses an environment source with a synchronous schema.
 *
 * ## When to Use
 * Use at process startup or request setup boundaries after selecting the
 * relevant keys with {@link pickEnv}.
 *
 * ## AI Usage
 * Do not read directly from `process.env` throughout application code. Build a
 * typed config object once, then inject it where needed.
 *
 * @category adapters
 * @since 0.2.0
 */
export function parseEnvSafe<T, E = Error>(
  schema: EnvSchema<T, E>,
  source: EnvSource = getDefaultEnv(),
): SafeResult<T, E> {
  return parseSafe(schema, source);
}

/**
 * Async version of {@link parseEnvSafe}.
 *
 * @category adapters
 * @since 0.2.0
 */
export async function parseEnvAsyncSafe<T, E = Error>(
  schema: EnvAsyncSchema<T, E>,
  source: EnvSource = getDefaultEnv(),
): Promise<SafeResult<T, E>> {
  return await parseAsyncSafe(schema, source);
}
