import type { SafeResult } from "yieldless/error";

/**
 * Minimal Hono-like context required by {@link honoHandler}.
 *
 * @category models
 * @since 0.2.0
 */
export interface JsonContext {
  json(body: unknown, status?: number): Response | Promise<Response>;
}

/**
 * Default JSON body emitted for mapped route errors.
 *
 * @category models
 * @since 0.2.0
 */
export interface ErrorResponseBody {
  readonly error: string;
  readonly message: string;
  readonly details?: unknown;
}

/**
 * Options for constructing an {@link HttpError}.
 *
 * @category models
 * @since 0.2.0
 */
export interface HttpErrorOptions {
  readonly code?: string;
  readonly details?: unknown;
  readonly expose?: boolean;
  readonly cause?: unknown;
}

/**
 * HTTP-aware error used by {@link honoHandler}.
 *
 * ## AI Usage
 * Set `expose: false` for server-side or sensitive failures. Client-safe 4xx
 * errors expose their message by default.
 *
 * @category errors
 * @since 0.2.0
 */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly expose: boolean;

  constructor(
    status: number,
    message: string,
    options: HttpErrorOptions = {},
  ) {
    super(message, { cause: options.cause });
    this.name = new.target.name;
    this.status = status;
    this.code = options.code ?? "http_error";
    this.details = options.details;
    this.expose = options.expose ?? status < 500;
  }
}

/**
 * 400 Bad Request error.
 *
 * @category errors
 * @since 0.2.0
 */
export class BadRequestError extends HttpError {
  constructor(message = "Bad request", options: HttpErrorOptions = {}) {
    super(400, message, { ...options, code: options.code ?? "bad_request" });
  }
}

/**
 * 401 Unauthorized error.
 *
 * @category errors
 * @since 0.2.0
 */
export class UnauthorizedError extends HttpError {
  constructor(message = "Unauthorized", options: HttpErrorOptions = {}) {
    super(401, message, { ...options, code: options.code ?? "unauthorized" });
  }
}

/**
 * 403 Forbidden error.
 *
 * @category errors
 * @since 0.2.0
 */
export class ForbiddenError extends HttpError {
  constructor(message = "Forbidden", options: HttpErrorOptions = {}) {
    super(403, message, { ...options, code: options.code ?? "forbidden" });
  }
}

/**
 * 404 Not Found error.
 *
 * @category errors
 * @since 0.2.0
 */
export class NotFoundError extends HttpError {
  constructor(message = "Not found", options: HttpErrorOptions = {}) {
    super(404, message, { ...options, code: options.code ?? "not_found" });
  }
}

/**
 * 409 Conflict error.
 *
 * @category errors
 * @since 0.2.0
 */
export class ConflictError extends HttpError {
  constructor(message = "Conflict", options: HttpErrorOptions = {}) {
    super(409, message, { ...options, code: options.code ?? "conflict" });
  }
}

/**
 * 422 Validation Error.
 *
 * @category errors
 * @since 0.2.0
 */
export class ValidationError extends HttpError {
  constructor(message = "Validation failed", options: HttpErrorOptions = {}) {
    super(422, message, { ...options, code: options.code ?? "validation_error" });
  }
}

/**
 * Tuple-returning route handler accepted by {@link honoHandler}.
 *
 * @category models
 * @since 0.2.0
 */
export type TupleRouteHandler<Context, Data, ErrorType = Error> = (
  context: Context,
) => PromiseLike<SafeResult<Data, ErrorType>> | SafeResult<Data, ErrorType>;

/**
 * Options for {@link honoHandler}.
 *
 * @category models
 * @since 0.2.0
 */
export interface HonoHandlerOptions<Context, Data, ErrorType = Error> {
  readonly successStatus?: number;
  readonly mapError?: (error: ErrorType) => HttpError;
  readonly onSuccess?: (
    context: Context,
    data: Data,
  ) => Response | Promise<Response>;
}

function toHttpError(error: unknown): HttpError {
  if (error instanceof HttpError) {
    return error;
  }

  if (error instanceof Error) {
    return new HttpError(500, error.message, {
      cause: error,
      code: "internal_error",
      expose: false,
    });
  }

  return new HttpError(500, "Internal Server Error", {
    code: "internal_error",
    details: error,
    expose: false,
  });
}

function createErrorBody(error: HttpError): ErrorResponseBody {
  const message = error.expose ? error.message : "Internal Server Error";

  return error.expose && error.details !== undefined
    ? {
        error: error.code,
        message,
        details: error.details,
      }
    : {
        error: error.code,
        message,
      };
}

/**
 * Converts tuple-returning handlers into Hono-style route handlers.
 *
 * ## Details
 * Success values are returned as JSON unless the value is already a `Response`
 * or `onSuccess` is provided. Errors are mapped to {@link HttpError} before
 * being serialized.
 *
 * ## AI Usage
 * Keep route business logic in a tuple-returning handler and use `mapError` to
 * translate domain errors into HTTP errors at the edge.
 *
 * @example
 * ```ts
 * import { honoHandler } from "yieldless/router";
 * import { ok } from "yieldless/error";
 *
 * const route = honoHandler(async (_context) => ok({ ok: true }));
 * ```
 *
 * @category adapters
 * @since 0.2.0
 */
export function honoHandler<
  Context extends JsonContext,
  Data,
  ErrorType = Error,
>(
  handler: TupleRouteHandler<Context, Data, ErrorType>,
  options: HonoHandlerOptions<Context, Data, ErrorType> = {},
): (context: Context) => Promise<Response> {
  return async (context: Context): Promise<Response> => {
    const result = await handler(context);

    if (result[0] !== null) {
      const error = options.mapError?.(result[0]) ?? toHttpError(result[0]);
      return await context.json(createErrorBody(error), error.status);
    }

    if (options.onSuccess !== undefined) {
      return await options.onSuccess(context, result[1] as Data);
    }

    if (result[1] instanceof Response) {
      return result[1];
    }

    return await context.json(result[1], options.successStatus ?? 200);
  };
}
