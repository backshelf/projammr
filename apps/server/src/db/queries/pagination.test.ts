import { describe, expect, it } from "bun:test";
import { createConcurrencyLimiter, settleAll } from "./pagination.js";

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("createConcurrencyLimiter", () => {
  it("caps active tasks to the configured concurrency and drains queued work in FIFO order", async () => {
    const limit = createConcurrencyLimiter(2);
    const gates = Array.from({ length: 5 }, () => deferred<number>());
    const thirdStarted = deferred<void>();
    const started: number[] = [];
    let active = 0;
    let peak = 0;

    const tasks = gates.map((gate, i) =>
      limit(async () => {
        started.push(i);
        if (i === 2) thirdStarted.resolve();
        active += 1;
        peak = Math.max(peak, active);
        try {
          return await gate.promise;
        } finally {
          active -= 1;
        }
      })
    );

    // Flush microtasks so the initial slots fill.
    await Promise.resolve();
    expect(started).toEqual([0, 1]);
    expect(peak).toBe(2);

    gates[0]!.resolve(10);
    await tasks[0];
    await thirdStarted.promise;
    expect(started).toEqual([0, 1, 2]);
    expect(peak).toBe(2);

    gates[1]!.resolve(20);
    gates[2]!.resolve(30);
    gates[3]!.resolve(40);
    gates[4]!.resolve(50);

    const results = await Promise.all(tasks);
    expect(results).toEqual([10, 20, 30, 40, 50]);
    expect(started).toEqual([0, 1, 2, 3, 4]);
    expect(peak).toBe(2);
  });

  it("releases its slot when a task rejects so queued tasks still run", async () => {
    const limit = createConcurrencyLimiter(1);
    const first = limit(async () => {
      throw new Error("boom");
    });
    const second = limit(async () => "ok");

    await expect(first).rejects.toThrow("boom");
    await expect(second).resolves.toBe("ok");
  });

  it("clamps non-positive concurrency values to 1", async () => {
    const limit = createConcurrencyLimiter(0);
    const gate = deferred<void>();
    let active = 0;
    let peak = 0;

    const a = limit(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await gate.promise;
      active -= 1;
    });
    const b = limit(async () => {
      active += 1;
      peak = Math.max(peak, active);
      active -= 1;
    });

    await Promise.resolve();
    expect(peak).toBe(1);
    gate.resolve();
    await Promise.all([a, b]);
    expect(peak).toBe(1);
  });
});

describe("settleAll", () => {
  it("returns fulfilled values in order", async () => {
    const [a, b, c] = await settleAll([
      Promise.resolve(1),
      Promise.resolve("two"),
      Promise.resolve({ three: true }),
    ]);
    expect(a).toBe(1);
    expect(b).toBe("two");
    expect(c).toEqual({ three: true });
  });

  it("waits for all promises to settle before throwing the first rejection and leaves no unhandled rejections", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      const slow = deferred<string>();
      const secondFailure = deferred<string>();
      let slowSettled = false;

      const settledPromise = settleAll([
        Promise.reject(new Error("first failure")),
        slow.promise.finally(() => {
          slowSettled = true;
        }),
        secondFailure.promise,
      ]);

      let settledEarly = false;
      void settledPromise.then(
        () => {
          settledEarly = true;
        },
        () => {
          settledEarly = true;
        }
      );

      await Promise.resolve();
      await Promise.resolve();
      expect(settledEarly).toBe(false);
      expect(slowSettled).toBe(false);

      secondFailure.reject(new Error("second failure"));
      slow.resolve("done");

      await expect(settledPromise).rejects.toThrow("first failure");
      expect(slowSettled).toBe(true);

      // Flush turn so any stray unhandledRejection would fire.
      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
