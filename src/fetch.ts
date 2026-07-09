import type { SafeResult } from "yieldless/error";
import { createTimeoutSignal } from "yieldless/signal";

/**
 * Options for {@link fetchSafe} and {@link fetchJsonSafe}.
 *
 * ## AI Usage
 * Pass a parent `signal` when the request belongs to a larger operation. Use
 * `timeoutMs` for local deadlines and `fetch` only for dependency injection in
 * tests, polyfills, or non-browser runtimes.
 *
 * @category models
 * @since 0.2.0
 */
export interface FetchSafeOptions extends RequestInit {
  /** Fetch implementation to call. Defaults to `globalThis.fetch`. */
  readonly fetch?: typeof fetch;
  /** Predicate used to decide whether a response status is successful. */
  readonly isOkStatus?: (response: Response) => boolean;
  /** Optional deadline for the request in milliseconds. */
  readonly timeoutMs?: number;
}

/**
 * Errors returned by {@link fetchSafe}.
 *
 * @category errors
 * @since 0.2.0
 */
export type FetchSafeError = Error | HttpStatusError;

/**
 * Errors returned by {@link fetchJsonSafe}.
 *
 * @category errors
 * @since 0.2.0
 */
export type FetchJsonError = FetchSafeError | JsonParseError;

/**
 * Error returned when no fetch implementation is available.
 *
 * @category errors
 * @since 0.2.0
 */
export class FetchUnavailableError extends Error {
  readonly code: "ERR_FETCH_UNAVAILABLE";

  constructor(message = "No fetch implementation is available.") {
    super(message);
    this.name = "FetchUnavailableError";
    this.code = "ERR_FETCH_UNAVAILABLE";
  }
}

/**
 * Error returned when a response fails the configured status predicate.
 *
 * ## Details
 * The original `Response` is preserved so callers can inspect headers or body
 * content if they need richer diagnostics.
 *
 * @category errors
 * @since 0.2.0
 */
export class HttpStatusError extends Error {
  readonly code: "ERR_HTTP_STATUS";
  readonly response: Response;
  readonly status: number;
  readonly statusText: string;
  readonly url: string;

  constructor(
    response: Response,
    message = `HTTP request failed with status ${String(response.status)}.`,
  ) {
    super(message);
    this.name = "HttpStatusError";
    this.code = "ERR_HTTP_STATUS";
    this.response = response;
    this.status = response.status;
    this.statusText = response.statusText;
    this.url = response.url;
  }
}

/**
 * Error returned when `response.json()` rejects.
 *
 * @category errors
 * @since 0.2.0
 */
export class JsonParseError extends Error {
  readonly code: "ERR_JSON_PARSE";
  override readonly cause: unknown;

  constructor(cause: unknown, message = "Failed to parse response JSON.") {
    super(message, { cause });
    this.name = "JsonParseError";
    this.code = "ERR_JSON_PARSE";
    this.cause = cause;
  }
}

function buildRequestInit(
  init: RequestInit,
  signal: AbortSignal | null | undefined,
): RequestInit {
  const requestInit: RequestInit = { ...init };

  if (signal !== undefined && signal !== null) {
    requestInit.signal = signal;
  }

  return requestInit;
}

/**
 * Runs native fetch with tuple errors, optional timeout, and non-2xx response
 * handling.
 *
 * ## Details
 * `fetchSafe()` returns `[null, Response]` only when the fetch call succeeds and
 * `isOkStatus(response)` returns true. Network errors, missing fetch support,
 * timeouts, and non-ok statuses are returned in the error slot.
 *
 * ## AI Usage
 * Prefer this over raw `fetch()` inside Yieldless flows. Do not call
 * `response.json()` after `fetchSafe()` unless you intentionally want to parse
 * the body yourself; use {@link fetchJsonSafe} for tuple-safe JSON parsing.
 *
 * @example
 * ```ts
 * import { fetchSafe } from "yieldless/fetch";
 *
 * const [error, response] = await fetchSafe("https://example.com/api", {
 *   fetch: async () => new Response("ok"),
 *   timeoutMs: 5_000,
 * });
 * ```
 *
 * @category adapters
 * @since 0.2.0
 */
export async function fetchSafe(
  input: RequestInfo | URL,
  options: FetchSafeOptions = {},
): Promise<SafeResult<Response, FetchSafeError>> {
  const {
    fetch: fetcher = globalThis.fetch,
    isOkStatus = (response: Response): boolean => response.ok,
    timeoutMs,
    ...init
  } = options;

  if (typeof fetcher !== "function") {
    return [new FetchUnavailableError(), null];
  }

  const timeoutOptions =
    init.signal === undefined || init.signal === null
      ? {}
      : { signal: init.signal };
  const timeout =
    timeoutMs === undefined
      ? null
      : createTimeoutSignal(timeoutMs, timeoutOptions);

  try {
    const response = await fetcher(
      input,
      buildRequestInit(init, timeout?.signal ?? init.signal),
    );

    if (!isOkStatus(response)) {
      return [new HttpStatusError(response), null];
    }

    return [null, response];
  } catch (error: unknown) {
    return [error as Error, null];
  } finally {
    timeout?.[Symbol.dispose]();
  }
}

/**
 * Reads a response body as JSON and captures parser failures in a typed error.
 *
 * ## AI Usage
 * Use after a response has already passed status handling. For a complete
 * fetch-and-parse operation, use {@link fetchJsonSafe}.
 *
 * @category adapters
 * @since 0.2.0
 */
export async function readJsonSafe<T = unknown>(
  response: Response,
): Promise<SafeResult<T, JsonParseError>> {
  try {
    return [null, (await response.json()) as T];
  } catch (error: unknown) {
    return [new JsonParseError(error), null];
  }
}

/**
 * Fetches a URL and parses a successful response as JSON.
 *
 * ## Details
 * Combines {@link fetchSafe} and {@link readJsonSafe}. A non-ok response is an
 * {@link HttpStatusError}; invalid JSON is a {@link JsonParseError}.
 *
 * ## AI Usage
 * Provide the generic response type when the caller already validated or
 * controls the API shape. Pair this with `parseSafe` or `parseEnvSafe` when the
 * JSON comes from an untrusted service.
 *
 * @example
 * ```ts
 * import { fetchJsonSafe } from "yieldless/fetch";
 *
 * const [error, user] = await fetchJsonSafe<{ id: string }>(
 *   "https://example.com/user",
 *   { fetch: async () => Response.json({ id: "user_1" }) },
 * );
 * ```
 *
 * @category adapters
 * @since 0.2.0
 */
export async function fetchJsonSafe<T = unknown>(
  input: RequestInfo | URL,
  options: FetchSafeOptions = {},
): Promise<SafeResult<T, FetchJsonError>> {
  const [fetchError, response] = await fetchSafe(input, options);

  if (fetchError) {
    return [fetchError, null];
  }

  return await readJsonSafe<T>(response);
}
