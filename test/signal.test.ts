import { describe, expect, it, vi } from "vitest";

import {
  anySignal,
  createTimeoutSignal,
  isAbortError,
  TimeoutError,
  withTimeout,
  withTimeoutSafe,
} from "yieldless/signal";

describe("yieldless/signal", () => {
  it("aborts an operation when the timeout expires", async () => {
    const running = withTimeout(
      async (signal) =>
        await new Promise((_, reject) => {
          signal.addEventListener(
            "abort",
            () => reject(signal.reason),
            { once: true },
          );
        }),
      { timeoutMs: 20 },
    );

    await expect(running).rejects.toBeInstanceOf(TimeoutError);
  });

  it("uses the parent signal when it aborts before the timeout", async () => {
    const controller = new AbortController();
    const running = withTimeout(
      async (signal) =>
        await new Promise((_, reject) => {
          signal.addEventListener(
            "abort",
            () => reject(signal.reason),
            { once: true },
          );
        }),
      {
        timeoutMs: 1_000,
        signal: controller.signal,
      },
    );

    setTimeout(() => {
      controller.abort(new Error("request canceled"));
    }, 20);

    await expect(running).rejects.toThrow("request canceled");
  });

  it("clears the timeout when the scope is disposed early", async () => {
    const timeout = createTimeoutSignal(20);
    const signal = timeout.signal;

    timeout[Symbol.dispose]();

    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });

    expect(signal.aborted).toBe(false);
  });

  it("does not schedule a timer when the parent signal is already aborted", () => {
    vi.useFakeTimers();

    try {
      const controller = new AbortController();
      controller.abort(new Error("already canceled"));

      const timeout = createTimeoutSignal(1_000, {
        signal: controller.signal,
      });

      expect(timeout.signal.aborted).toBe(true);
      expect(timeout.signal.reason).toBe(controller.signal.reason);
      expect(vi.getTimerCount()).toBe(0);

      timeout[Symbol.dispose]();
    } finally {
      vi.useRealTimers();
    }
  });

  it("withTimeoutSafe returns a TimeoutError tuple instead of rejecting", async () => {
    const [error, value] = await withTimeoutSafe(
      async (signal) =>
        await new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        }),
      { timeoutMs: 10 },
    );

    expect(value).toBeNull();
    expect(error).toBeInstanceOf(TimeoutError);
  });

  it("anySignal aborts when any parent aborts and skips undefined entries", () => {
    const first = new AbortController();
    const second = new AbortController();
    const linked = anySignal([first.signal, undefined, second.signal]);
    const reason = new Error("first source canceled");

    expect(linked.signal.aborted).toBe(false);
    first.abort(reason);

    expect(linked.signal.aborted).toBe(true);
    expect(linked.signal.reason).toBe(reason);

    linked[Symbol.dispose]();
  });

  it("anySignal inherits an already-aborted parent immediately", () => {
    const controller = new AbortController();
    const reason = new Error("already gone");
    controller.abort(reason);

    const linked = anySignal([controller.signal]);

    expect(linked.signal.aborted).toBe(true);
    expect(linked.signal.reason).toBe(reason);

    linked[Symbol.dispose]();
  });

  it("anySignal stops listening to parents after dispose", () => {
    const controller = new AbortController();
    const linked = anySignal([controller.signal]);

    linked[Symbol.dispose]();
    controller.abort(new Error("too late"));

    expect(linked.signal.aborted).toBe(false);
  });

  it("isAbortError recognizes cancellation reasons", () => {
    const controller = new AbortController();
    controller.abort();

    expect(isAbortError(controller.signal.reason)).toBe(true);
    expect(isAbortError(new DOMException("stop", "AbortError"))).toBe(true);
    expect(isAbortError(new Error("ordinary failure"))).toBe(false);
    expect(isAbortError("AbortError")).toBe(false);
    expect(isAbortError(null)).toBe(false);
  });

  it("rejects invalid timeout values", () => {
    expect(() => createTimeoutSignal(-1)).toThrow(
      "timeoutMs must be a non-negative finite number.",
    );
    expect(() => createTimeoutSignal(Number.NaN)).toThrow(
      "timeoutMs must be a non-negative finite number.",
    );
    expect(() => createTimeoutSignal(Number.POSITIVE_INFINITY)).toThrow(
      "timeoutMs must be a non-negative finite number.",
    );
  });
});
