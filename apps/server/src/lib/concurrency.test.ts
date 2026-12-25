import { describe, expect, it } from "bun:test";
import {
  forEachPrefetched,
  OBJECT_READ_CONCURRENCY,
  prefetchStream,
} from "./concurrency.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("prefetchStream", () => {
  it("yields empty for empty input", async () => {
    const out: number[] = [];
    for await (const value of prefetchStream([], 4, async (n: number) => n)) {
      out.push(value);
    }
    expect(out).toEqual([]);
  });

  it("preserves exact input order when later items resolve first and bounds peak concurrency", async () => {
    const windowSize = 4;
    const total = 12;
    const items = Array.from({ length: total }, (_, i) => i);
    const gates = items.map(() => deferred<number>());
    let inFlight = 0;
    let peakInFlight = 0;
    const started: number[] = [];

    const gen = prefetchStream(items, windowSize, async (item, index) => {
      started.push(index);
      inFlight++;
      peakInFlight = Math.max(peakInFlight, inFlight);
      try {
        return await gates[index]!.promise;
      } finally {
        inFlight--;
      }
    });

    const outPromise = (async () => {
      const results: number[] = [];
      for await (const value of gen) {
        results.push(value);
      }
      return results;
    })();

    // Wait a microtask for initial window priming.
    await Promise.resolve();
    expect(started).toEqual([0, 1, 2, 3]);
    expect(peakInFlight).toBe(windowSize);

    // Resolve each wave in reverse order to ensure ordering is preserved.
    for (let waveStart = 0; waveStart < total; waveStart += windowSize) {
      const waveEnd = Math.min(total, waveStart + windowSize);
      for (let i = waveEnd - 1; i >= waveStart; i--) {
        gates[i]!.resolve(i * 10);
      }
      // Yield to let the consumer pull the resolved wave and start the next.
      await new Promise((r) => setTimeout(r, 0));
    }

    const results = await outPromise;
    expect(results).toEqual(items.map((i) => i * 10));
    expect(peakInFlight).toBe(windowSize);
    expect(peakInFlight).toBeGreaterThan(1);
    expect(peakInFlight).toBeLessThanOrEqual(windowSize);
  });

  it("stops prefetching on early consumer break and suppresses unhandled rejections", async () => {
    const items = Array.from({ length: 10 }, (_, i) => i);
    const gates = items.map(() => deferred<number>());
    const started: number[] = [];
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      const gen = prefetchStream(items, 4, async (_item, index) => {
        started.push(index);
        return await gates[index]!.promise;
      });

      const firstNext = gen.next();
      await Promise.resolve();
      expect(started).toEqual([0, 1, 2, 3]);

      gates[0]!.resolve(100);
      expect(await firstNext).toEqual({ value: 100, done: false });

      // Consumer breaks early before requesting item 1.
      await gen.return(undefined);

      // No additional items beyond the initial window should ever start.
      expect(started).toEqual([0, 1, 2, 3]);

      // Rejecting queued in-flight promises must not trigger unhandledRejection.
      gates[1]!.reject(new Error("queued failure 1"));
      gates[2]!.reject(new Error("queued failure 2"));
      gates[3]!.resolve(300);
      await new Promise((r) => setTimeout(r, 10));

      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("propagates mid-stream errors cleanly without unhandled rejections from queued promises", async () => {
    const items = Array.from({ length: 10 }, (_, i) => i);
    const gates = items.map(() => deferred<number>());
    const started: number[] = [];
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      const boom = new Error("boom at index 1");
      const gen = prefetchStream(items, 4, async (_item, index) => {
        started.push(index);
        return await gates[index]!.promise;
      });

      const firstNext = gen.next();
      await Promise.resolve();
      gates[0]!.resolve(0);
      expect(await firstNext).toEqual({ value: 0, done: false });

      // Start pulling index 1 (which also enqueues index 4).
      const secondNext = gen.next();
      await Promise.resolve();
      expect(started).toEqual([0, 1, 2, 3, 4]);

      // Both index 1 and a later queued promise reject.
      gates[2]!.reject(new Error("later queued failure"));
      gates[1]!.reject(boom);

      await expect(secondNext).rejects.toBe(boom);

      // No further items beyond index 4 should be started.
      expect(started).toEqual([0, 1, 2, 3, 4]);

      gates[3]!.reject(new Error("another queued failure"));
      gates[4]!.resolve(4);
      await new Promise((r) => setTimeout(r, 10));

      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("exports OBJECT_READ_CONCURRENCY as 16", () => {
    expect(OBJECT_READ_CONCURRENCY).toBe(16);
  });
});

describe("forEachPrefetched", () => {
  it("prefetches the next group while the current group is being processed", async () => {
    const commitStarted = deferred<void>();
    const commitRelease = deferred<void>();
    const events: string[] = [];

    async function* groups() {
      events.push("produce:0");
      yield 0;
      events.push("produce:1");
      yield 1;
      events.push("produce:done");
    }

    const run = forEachPrefetched(
      groups(),
      () => true,
      async (group) => {
        events.push(`commit-start:${group}`);
        if (group === 0) {
          commitStarted.resolve();
          await commitRelease.promise;
        }
        events.push(`commit-end:${group}`);
      }
    );

    await commitStarted.promise;
    // Prefetch for group 1 was dispatched before group 0 finished committing.
    expect(events).toEqual(["produce:0", "produce:1", "commit-start:0"]);

    commitRelease.resolve();
    await run;

    expect(events).toEqual([
      "produce:0",
      "produce:1",
      "commit-start:0",
      "commit-end:0",
      "produce:done",
      "commit-start:1",
      "commit-end:1",
    ]);
  });

  it("pauses prefetching when shouldPrefetch returns false", async () => {
    const commitStarted = deferred<void>();
    const commitRelease = deferred<void>();
    const events: string[] = [];

    async function* groups() {
      events.push("produce:0");
      yield { id: 0, oversized: true };
      events.push("produce:1");
      yield { id: 1, oversized: false };
    }

    const run = forEachPrefetched(
      groups(),
      (group) => !group.oversized,
      async (group) => {
        events.push(`commit-start:${group.id}`);
        if (group.id === 0) {
          commitStarted.resolve();
          await commitRelease.promise;
        }
        events.push(`commit-end:${group.id}`);
      }
    );

    await commitStarted.promise;
    await Promise.resolve();
    // Group 1 must NOT be produced while oversized group 0 is still committing.
    expect(events).toEqual(["produce:0", "commit-start:0"]);

    commitRelease.resolve();
    await run;

    expect(events).toEqual([
      "produce:0",
      "commit-start:0",
      "commit-end:0",
      "produce:1",
      "commit-start:1",
      "commit-end:1",
    ]);
  });

  it("commits the current group before throwing a prefetched source error without unhandled rejections", async () => {
    const boom = new Error("bad record in next group");
    const committed: number[] = [];
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);

    async function* failingGroups() {
      yield 0;
      throw boom;
    }

    try {
      await expect(
        forEachPrefetched(
          failingGroups(),
          () => true,
          async (group) => {
            await new Promise((r) => setTimeout(r, 10));
            committed.push(group);
          }
        )
      ).rejects.toBe(boom);

      expect(committed).toEqual([0]);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("closes the source iterator and suppresses unhandled rejections when onItem throws early", async () => {
    let closed = false;
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);

    async function* groups() {
      try {
        yield 0;
        yield 1;
        yield 2;
      } finally {
        closed = true;
      }
    }

    try {
      await expect(
        forEachPrefetched(
          groups(),
          () => true,
          async (group) => {
            if (group === 0) throw new Error("storage_limit");
          }
        )
      ).rejects.toThrow("storage_limit");

      await new Promise((r) => setTimeout(r, 10));
      expect(closed).toBe(true);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
