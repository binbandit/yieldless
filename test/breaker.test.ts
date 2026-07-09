import { describe, expect, it } from "vitest";

import { CircuitOpenError, createCircuitBreaker } from "yieldless/breaker";

describe("yieldless/breaker", () => {
  it("opens after the failure threshold", async () => {
    const breaker = createCircuitBreaker(
      async () => [new Error("offline"), null] as const,
      {
        cooldownMs: 100,
        failureThreshold: 2,
      },
    );

    await breaker();
    await breaker();
    const [error, value] = await breaker();

    expect(value).toBeNull();
    expect(error).toBeInstanceOf(CircuitOpenError);
    expect(breaker.state).toBe("open");
  });

  it("moves through half-open and closes after success", async () => {
    let shouldFail = true;
    const breaker = createCircuitBreaker(
      async () =>
        shouldFail
          ? [new Error("offline"), null] as const
          : [null, "ok"] as const,
      {
        cooldownMs: 0,
        failureThreshold: 1,
      },
    );

    await breaker();
    shouldFail = false;

    await expect(breaker()).resolves.toEqual([null, "ok"]);
    expect(breaker.state).toBe("closed");
  });

  it("supports shouldTrip filters", async () => {
    const breaker = createCircuitBreaker(
      async () => [new Error("validation"), null] as const,
      {
        cooldownMs: 0,
        failureThreshold: 1,
        shouldTrip: (error) => error.message !== "validation",
      },
    );

    await breaker();

    expect(breaker.state).toBe("closed");
    expect(breaker.failureCount).toBe(0);
  });

  it("passes an abort signal linked to the creation-time parent signal", async () => {
    const controller = new AbortController();
    let observed: AbortSignal | undefined;

    const breaker = createCircuitBreaker(
      async (signal) => {
        observed = signal;

        await new Promise<void>((resolve) => {
          signal.addEventListener("abort", () => resolve(), { once: true });
        });

        return [signal.reason as Error, null] as const;
      },
      {
        cooldownMs: 0,
        failureThreshold: 5,
        signal: controller.signal,
      },
    );

    const running = breaker();
    controller.abort(new Error("shutting down"));
    const [error] = await running;

    expect(observed?.aborted).toBe(true);
    expect(error?.message).toBe("shutting down");
  });

  it("limits concurrent half-open probes", async () => {
    let release: (() => void) | undefined;
    let shouldFail = true;
    let calls = 0;

    const breaker = createCircuitBreaker(
      async () => {
        if (shouldFail) {
          return [new Error("offline"), null] as const;
        }

        calls += 1;

        await new Promise<void>((resolve) => {
          release = resolve;
        });

        return [null, "ok"] as const;
      },
      { cooldownMs: 0, failureThreshold: 1 },
    );

    await breaker();
    shouldFail = false;

    const probe = breaker();
    await new Promise((resolve) => setTimeout(resolve, 0));

    // While the single allowed probe is in flight, other callers must not
    // stampede the recovering dependency.
    const [blockedError] = await breaker();
    expect(blockedError).toBeInstanceOf(CircuitOpenError);
    expect(calls).toBe(1);

    release?.();
    await expect(probe).resolves.toEqual([null, "ok"]);
    expect(breaker.state).toBe("closed");
  });

  it("can be reset manually", async () => {
    const breaker = createCircuitBreaker(
      async () => [new Error("offline"), null] as const,
      {
        cooldownMs: 1_000,
        failureThreshold: 1,
      },
    );

    await breaker();
    breaker.reset();

    expect(breaker.state).toBe("closed");
    expect(breaker.failureCount).toBe(0);
  });
});
