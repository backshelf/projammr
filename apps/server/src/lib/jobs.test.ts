import { describe, expect, it, mock, spyOn } from "bun:test";
import {
  restoreInstancePolicy,
  stubInstancePolicy,
} from "../test/instance-policy.js";
import { DEFAULT_INSTANCE_POLICY } from "./instance-policy.js";
import { mediaQueue, TaskQueue } from "./jobs.js";

function deferred() {
  let settle!: () => void;
  const promise = new Promise<void>((resolve) => (settle = resolve));
  return { promise, settle };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("TaskQueue", () => {
  it("caps concurrency and reacts immediately when concurrency is raised, lowered, or changed via policy", async () => {
    const queue = new TaskQueue(2);
    const gates = Array.from({ length: 5 }, deferred);
    const started: number[] = [];

    gates.forEach((gate, i) => {
      queue.enqueue(`task-${i}`, () => {
        started.push(i);
        return gate.promise;
      });
    });
    expect(started).toEqual([0, 1]);

    // Raising concurrency starts waiting tasks immediately.
    queue.setConcurrency(3);
    expect(started).toEqual([0, 1, 2]);

    // Lowering concurrency lets running tasks finish without starting new ones until below cap.
    queue.setConcurrency(1);
    gates[0]!.settle();
    gates[1]!.settle();
    await flush();
    expect(started).toEqual([0, 1, 2]);

    gates[2]!.settle();
    await flush();
    expect(started).toEqual([0, 1, 2, 3]);

    gates[3]!.settle();
    gates[4]!.settle();
    await queue.idle();
    expect(started).toEqual([0, 1, 2, 3, 4]);

    // mediaQueue follows live instance policy changes.
    try {
      stubInstancePolicy({ jobs: { analysisWorkers: 5 } });
      expect(mediaQueue.concurrency).toBe(5);
    } finally {
      restoreInstancePolicy();
    }
    expect(mediaQueue.concurrency).toBe(
      DEFAULT_INSTANCE_POLICY.jobs.analysisWorkers
    );
  });

  it("coalesces duplicate keys while pending or running and frees the key once settled", async () => {
    const queue = new TaskQueue(1);
    const blocker = deferred();
    const run = mock(async () => {});

    queue.enqueue("blocker", () => blocker.promise);
    queue.enqueue("same", run);
    queue.enqueue("same", run);
    expect(queue.size).toBe(2);

    blocker.settle();
    await queue.idle();
    expect(run).toHaveBeenCalledTimes(1);

    queue.enqueue("same", run);
    await queue.idle();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("tracks pending positions, removes pending tasks without stopping running ones, and continues past rejections", async () => {
    const errors = spyOn(process.stderr, "write").mockImplementation(
      () => true
    );
    try {
      const queue = new TaskQueue(1);
      const blocker = deferred();
      const dropped = mock(async () => {});
      const after = mock(async () => {});

      queue.enqueue("running", () => blocker.promise);
      queue.enqueue("drop-me", dropped);
      queue.enqueue("bad", async () => {
        throw new Error("unreadable file");
      });
      queue.enqueue("good", after);

      expect(queue.position("running")).toBeNull();
      expect(queue.position("drop-me")).toBe(1);
      expect(queue.position("bad")).toBe(2);
      expect(queue.remove("running")).toBe(false);
      expect(queue.remove("drop-me")).toBe(true);
      expect(queue.position("bad")).toBe(1);

      blocker.settle();
      await queue.idle();
      expect(dropped).not.toHaveBeenCalled();
      expect(after).toHaveBeenCalledTimes(1);
    } finally {
      errors.mockRestore();
    }
  });

  it("resolves settled() per key across pending, running, re-enqueued, removed, unknown, and rejected tasks", async () => {
    const errors = spyOn(process.stderr, "write").mockImplementation(
      () => true
    );
    try {
      const queue = new TaskQueue(1);
      const blocker = deferred();
      const mine = deferred();
      let mineDone = false;
      let removedDone = false;

      queue.enqueue("blocker", () => blocker.promise);
      queue.enqueue("mine", () => mine.promise);
      queue.enqueue("removed", async () => {});

      await queue.settled("unknown");
      void queue.settled("mine").then(() => (mineDone = true));
      void queue.settled("removed").then(() => (removedDone = true));

      expect(queue.remove("removed")).toBe(true);
      await flush();
      expect(removedDone).toBe(true);
      expect(mineDone).toBe(false);

      blocker.settle();
      await flush();
      // Still running; re-enqueuing while running must not hang settled().
      queue.enqueue("mine", async () => {});
      expect(mineDone).toBe(false);

      mine.settle();
      await flush();
      expect(mineDone).toBe(true);

      queue.enqueue("bad", async () => {
        throw new Error("boom");
      });
      await queue.settled("bad");
      expect(queue.size).toBe(0);
    } finally {
      errors.mockRestore();
    }
  });

  it("rejects non-positive or non-integer concurrency limits in constructor and setConcurrency", () => {
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new TaskQueue(bad)).toThrow(RangeError);
    }

    const queue = new TaskQueue(2);
    for (const bad of [0, -2, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => queue.setConcurrency(bad)).toThrow(RangeError);
    }
    expect(queue.concurrency).toBe(2);
  });

  it("resolves idle() when removing pending tasks empties the queue", async () => {
    const queue = new TaskQueue(1);
    const blocker = deferred();
    const skipped = mock(async () => {});

    queue.enqueue("blocker", () => blocker.promise);
    queue.enqueue("pending", skipped);

    let idleResolved = false;
    const idlePromise = queue.idle().then(() => {
      idleResolved = true;
    });

    expect(queue.remove("pending")).toBe(true);
    await flush();
    expect(idleResolved).toBe(false);

    blocker.settle();
    await idlePromise;
    expect(idleResolved).toBe(true);
    expect(skipped).not.toHaveBeenCalled();

    // Direct remove() when only pending items remain (e.g. a queued task
    // removed before active finishes or after queue drops to empty) must
    // also notify idle waiters.
    const emptyIdle = queue.idle();
    await emptyIdle;
    expect(queue.size).toBe(0);
  });
});
