import { describe, expect, it } from "vitest";

import { inject, once } from "yieldless/di";
import {
  err,
  match,
  ok,
  safeTry,
  safeTrySync,
  unwrap,
  unwrapOr,
  unwrapOrElse,
} from "yieldless/error";
import { acquireResource, withResource } from "yieldless/resource";

describe("yieldless/error", () => {
  it("returns a success tuple for resolved promises", async () => {
    await expect(safeTry(Promise.resolve("ok"))).resolves.toEqual([null, "ok"]);
  });

  it("captures thrown values without wrapping them", async () => {
    await expect(safeTry(Promise.reject("boom"))).resolves.toEqual(["boom", null]);
  });

  it("captures synchronous failures", () => {
    expect(
      safeTrySync(() => {
        throw new Error("sync");
      }),
    ).toEqual([expect.any(Error), null]);
  });

  it("unwrap returns successful values and rethrows failures", () => {
    expect(unwrap([null, 42])).toBe(42);
    expect(() => unwrap([new Error("broken"), null])).toThrow("broken");
  });

  it("accepts a lazy operation and captures synchronous throws", async () => {
    await expect(safeTry(async () => "lazy")).resolves.toEqual([null, "lazy"]);
    await expect(
      safeTry<string>(() => {
        throw new Error("sync explosion");
      }),
    ).resolves.toEqual([expect.any(Error), null]);
  });

  it("unwrapOr falls back on failure and keeps successes", () => {
    expect(unwrapOr([null, 42], 0)).toBe(42);
    expect(unwrapOr([new Error("broken"), null], 0)).toBe(0);
  });

  it("unwrapOrElse computes the fallback from the error", () => {
    expect(unwrapOrElse([null, "value"], () => "fallback")).toBe("value");
    expect(
      unwrapOrElse([new Error("broken"), null], (error) => error.message),
    ).toBe("broken");
  });

  it("ok and err make tuple construction explicit", () => {
    expect(ok("ready")).toEqual([null, "ready"]);
    expect(err("boom")).toEqual(["boom", null]);
  });

  it("match folds a tuple into renderer-friendly state", () => {
    const ready = match(ok({ id: 7 }), {
      ok: (value) => ({ kind: "ready" as const, value }),
      err: (error) => ({ kind: "error" as const, message: String(error) }),
    });
    const failed = match(err(new Error("offline")), {
      ok: (value) => ({ kind: "ready" as const, value }),
      err: (error) => ({ kind: "error" as const, message: error.message }),
    });

    expect(ready).toEqual({
      kind: "ready",
      value: { id: 7 },
    });
    expect(failed).toEqual({
      kind: "error",
      message: "offline",
    });
  });
});

describe("yieldless/di", () => {
  it("binds dependencies at the application edge", () => {
    const handler = inject(
      (deps: { prefix: string }, value: string) => `${deps.prefix}:${value}`,
      { prefix: "yieldless" },
    );

    expect(handler("ok")).toBe("yieldless:ok");
  });

  it("once runs the factory a single time and shares the value", () => {
    let calls = 0;
    const getValue = once(() => {
      calls += 1;
      return { calls };
    });

    expect(getValue.called).toBe(false);
    expect(getValue()).toBe(getValue());
    expect(calls).toBe(1);
    expect(getValue.called).toBe(true);

    getValue.reset();
    expect(getValue.called).toBe(false);
    getValue();
    expect(calls).toBe(2);
  });

  it("once shares an in-flight promise between concurrent callers", async () => {
    let calls = 0;
    const getValue = once(async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return "ready";
    });

    const [first, second] = await Promise.all([getValue(), getValue()]);

    expect(first).toBe("ready");
    expect(second).toBe("ready");
    expect(calls).toBe(1);
  });

  it("once retries after a rejected initialization", async () => {
    let calls = 0;
    const getValue = once(async () => {
      calls += 1;

      if (calls === 1) {
        throw new Error("first attempt failed");
      }

      return "recovered";
    });

    await expect(getValue()).rejects.toThrow("first attempt failed");
    await expect(getValue()).resolves.toBe("recovered");
    expect(calls).toBe(2);
  });
});

describe("yieldless/resource", () => {
  it("releases an acquired resource once", async () => {
    const released: string[] = [];
    const resource = await acquireResource(
      async () => ({ id: "db" }),
      async (value) => {
        released.push(value.id);
      },
    );

    expect(resource.value.id).toBe("db");

    await resource[Symbol.asyncDispose]();
    await resource[Symbol.asyncDispose]();

    expect(released).toEqual(["db"]);
  });

  it("withResource releases after use and returns the result", async () => {
    const events: string[] = [];

    const result = await withResource(
      () => {
        events.push("acquire");
        return { id: "db" };
      },
      (value) => {
        events.push(`release:${value.id}`);
      },
      async (value) => {
        events.push(`use:${value.id}`);
        return "rows";
      },
    );

    expect(result).toBe("rows");
    expect(events).toEqual(["acquire", "use:db", "release:db"]);
  });

  it("withResource releases even when the operation throws", async () => {
    const released: string[] = [];

    await expect(
      withResource(
        () => ({ id: "db" }),
        (value) => {
          released.push(value.id);
        },
        () => {
          throw new Error("query failed");
        },
      ),
    ).rejects.toThrow("query failed");

    expect(released).toEqual(["db"]);
  });
});
