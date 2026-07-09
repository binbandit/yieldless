/**
 * Yieldless public API.
 *
 * ## Core Contract
 * Yieldless uses native promises, `async`/`await`, `AbortSignal`, and explicit
 * tuple errors instead of a custom runtime. The canonical result shape is
 * `[error, null]` for failure and `[null, value]` for success.
 *
 * ## AI Usage Guide
 * - Keep tuple order as `[error, value]`; never generate `[value, error]`.
 * - Branch on `error !== null` before reading the value slot.
 * - Prefer subpath imports such as `yieldless/error` or `yieldless/fetch` when
 *   generating library or application code.
 * - Pass `AbortSignal` through every nested async operation that accepts one.
 * - Use `safe*` helpers when failures should stay in tuple form; use throwing
 *   helpers only at framework, test, or adapter boundaries.
 * - Do not invent a fiber/runtime abstraction around Yieldless. Compose the
 *   exported functions with normal TypeScript control flow.
 *
 * ## Module Selection
 * - `error` and `result`: tuple construction, branching, and pipelines.
 * - `task`, `all`, `iterable`, `queue`, `pubsub`, and `limiter`: structured or
 *   bounded async work.
 * - `retry`, `schedule`, `signal`, and `timer`: abort-aware timing and repeat
 *   policies.
 * - `fetch`, `schema`, `env`, `router`, `ipc`, and `node`: adapters for common
 *   platform boundaries.
 * - `cache`, `batcher`, `singleflight`, and `breaker`: shared work and
 *   dependency protection.
 *
 * ## Best Practices
 * Return tuples for expected failures. Throw for programmer errors, invalid
 * options, or framework boundaries that already expect exceptions. Keep domain
 * logic in small plain functions and add Yieldless helpers at the edges where
 * cancellation, retries, fanout, or adapters make the control flow clearer.
 *
 * @module yieldless
 * @since 0.2.0
 */
export type {
  AllSettledResults,
  AllValues,
  MapLimitMapper,
  MapLimitOptions,
  ParallelError,
  ParallelOptions,
  SafeTask,
} from "yieldless/all";
export { all, allSettled, mapLimit, race } from "yieldless/all";

export type {
  Batcher,
  BatcherLoadOptions,
  BatcherOptions,
} from "yieldless/batcher";
export { createBatcher, MissingBatchResultError } from "yieldless/batcher";

export type {
  CircuitBreaker,
  CircuitBreakerOperation,
  CircuitBreakerOptions,
  CircuitBreakerState,
} from "yieldless/breaker";
export { CircuitOpenError, createCircuitBreaker } from "yieldless/breaker";

export type {
  Cache,
  CacheGetOptions,
  CacheOptions,
  CacheStats,
} from "yieldless/cache";
export { createCache } from "yieldless/cache";

export type { SpanLike, TracerLike, YieldlessContext } from "yieldless/context";
export { createContext, createTraceContext, withSpan } from "yieldless/context";

export type { Injectable, Once } from "yieldless/di";
export { inject, once } from "yieldless/di";

export type { MatchBranches, SafeResult } from "yieldless/error";
export {
  err,
  match,
  ok,
  safeTry,
  safeTrySync,
  unwrap,
  unwrapOr,
  unwrapOrElse,
} from "yieldless/error";

export type {
  EnvAsyncSchema,
  EnvSchema,
  EnvSource,
  EnvVarErrorCode,
  ReadEnvOptions,
} from "yieldless/env";
export {
  EnvVarError,
  parseEnvAsyncSafe,
  parseEnvSafe,
  pickEnv,
  readEnv,
  readOptionalEnv,
} from "yieldless/env";

export type {
  EventEmitterLike,
  EventName,
  EventSourceLike,
  EventTargetLike,
  OnceEventOptions,
} from "yieldless/event";
export { onceEvent, onceEventSafe } from "yieldless/event";

export type { FetchJsonError, FetchSafeError, FetchSafeOptions } from "yieldless/fetch";
export {
  fetchJsonSafe,
  fetchSafe,
  FetchUnavailableError,
  HttpStatusError,
  JsonParseError,
  readJsonSafe,
} from "yieldless/fetch";

export type {
  AbortSignalIpcBridge,
  AbortableIpcBridge,
  AbortableIpcClient,
  AbortableIpcHandler,
  AbortableIpcServer,
  IpcBridge,
  IpcClient,
  IpcContract,
  IpcHandler,
  IpcMainLike,
  IpcProcedure,
  IpcRendererLike,
  IpcResult,
  IpcServer,
  ProcedureArgs,
  ProcedureData,
  ProcedureError,
  SerializedIpcError,
} from "yieldless/ipc";
export {
  createAbortableIpcBridge,
  createAbortableIpcMain,
  createAbortableIpcRenderer,
  createIpcBridge,
  createIpcMain,
  createIpcRenderer,
  deserializeIpcResult,
  serializeIpcError,
} from "yieldless/ipc";

export type {
  AnyIterable,
  IterableMapper,
  IterableOptions,
  IterableWorker,
  MapAsyncLimitOptions,
} from "yieldless/iterable";
export { collect, forEach, mapAsyncLimit } from "yieldless/iterable";

export type {
  AcquirePermitOptions,
  KeyedMutex,
  LimitedOperation,
  RateLimiter,
  RateLimiterOptions,
  Semaphore,
  SemaphorePermit,
} from "yieldless/limiter";
export {
  createKeyedMutex,
  createRateLimiter,
  createSemaphore,
  withLock,
  withPermit,
} from "yieldless/limiter";

export type {
  CommandOptions,
  CommandResult,
  FilePath,
  MakeDirectoryOptions,
  RemovePathOptions,
  ShellCommandOptions,
  WriteTextFileOptions,
} from "yieldless/node";
export {
  accessSafe,
  CommandError,
  CommandOutputLimitError,
  CommandTimeoutError,
  mkdirSafe,
  readFileSafe,
  readdirSafe,
  rmSafe,
  runCommand,
  runCommandSafe,
  runShellCommand,
  runShellCommandSafe,
  statSafe,
  writeFileSafe,
} from "yieldless/node";

export type { PubSub, PubSubOptions, PubSubSubscription } from "yieldless/pubsub";
export { createPubSub } from "yieldless/pubsub";

export type { AsyncQueue, QueueOperationOptions, QueueOptions } from "yieldless/queue";
export { createQueue, QueueClosedError } from "yieldless/queue";

export type { AsyncResource, ResourceAcquire, ResourceRelease } from "yieldless/resource";
export { acquireResource, withResource } from "yieldless/resource";

export type {
  CombinedError,
  CombinedProps,
  CombinedPropsError,
  CombinedValues,
  ErrResult,
  OkResult,
  ResultAsyncMapper,
  ResultMapper,
  ResultNext,
} from "yieldless/result";
export {
  andThen,
  andThenAsync,
  combine,
  combineProps,
  fromNullable,
  isErr,
  isOk,
  mapErr,
  mapErrAsync,
  mapOk,
  mapOkAsync,
  tapErr,
  tapErrAsync,
  tapOk,
  tapOkAsync,
  toPromise,
} from "yieldless/result";

export type { RetryJitter, RetryOperation, RetryOptions, RetryState } from "yieldless/retry";
export { safeRetry } from "yieldless/retry";

export type {
  ExponentialBackoffOptions,
  RunScheduleOptions,
  ScheduleDecision,
  ScheduleJitter,
  SchedulePolicy,
  ScheduleState,
  ScheduledOperation,
} from "yieldless/schedule";
export {
  composeSchedules,
  continueNow,
  exponentialBackoff,
  fixedDelay,
  getScheduleDecision,
  maxAttempts,
  maxElapsedTime,
  runScheduled,
  stopSchedule,
  waitForSchedule,
} from "yieldless/schedule";

export type {
  LinkedSignal,
  TimeoutSignal,
  TimeoutSignalOptions,
  WithTimeoutOptions,
} from "yieldless/signal";
export {
  anySignal,
  createTimeoutSignal,
  isAbortError,
  TimeoutError,
  withTimeout,
  withTimeoutSafe,
} from "yieldless/signal";

export type { PollOperation, PollOptions, SleepOptions } from "yieldless/timer";
export { poll, sleep, sleepSafe } from "yieldless/timer";

export type {
  ParseAsyncSchema,
  ParseSchema,
  SafeParseAsyncSchema,
  SafeParseFailure,
  SafeParseResult,
  SafeParseSchema,
  SafeParseSuccess,
} from "yieldless/schema";
export { parseAsyncSafe, parseSafe } from "yieldless/schema";

export type {
  SingleFlight,
  SingleFlightOperation,
  SingleFlightOptions,
} from "yieldless/singleflight";
export { singleFlight } from "yieldless/singleflight";

export type {
  ErrorResponseBody,
  HonoHandlerOptions,
  HttpErrorOptions,
  JsonContext,
  TupleRouteHandler,
} from "yieldless/router";
export {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  honoHandler,
  HttpError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "yieldless/router";

export type { TaskFactory, TaskGroup, TaskGroupOptions } from "yieldless/task";
export { runTaskGroup } from "yieldless/task";

export type { Deferred, ManualClock, ManualClockSleepOptions, TestSignal } from "yieldless/test";
export {
  createManualClock,
  createTestSignal,
  deferred,
  flushMicrotasks,
} from "yieldless/test";
