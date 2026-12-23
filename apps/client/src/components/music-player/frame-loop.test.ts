import { afterEach, describe, expect, it, mock } from "bun:test";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import {
  DEFAULT_FRAME_MS,
  startFrameLoop,
} from "@/components/music-player/frame-loop";

interface FakeEnv {
  setNow: (ms: number) => void;
  setHidden: (hidden: boolean) => void;
  step: (now: number) => void;
  pendingCount: () => number;
  cancelMock: ReturnType<typeof mock>;
  listenerCount: () => number;
}

function setupEnv(initialNow = 1000, initialHidden = false): FakeEnv {
  let perfNow = initialNow;
  let hidden = initialHidden;
  let nextId = 1;
  const callbacks = new Map<number, FrameRequestCallback>();
  const visibilityListeners = new Set<() => void>();

  const cancelMock = mock((id: number) => {
    callbacks.delete(id);
  });

  stubGlobal("performance", {
    now: () => perfNow,
  });

  stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    const id = nextId++;
    callbacks.set(id, cb);
    return id;
  });

  stubGlobal("cancelAnimationFrame", cancelMock);

  stubGlobal("document", {
    get hidden() {
      return hidden;
    },
    addEventListener(type: string, listener: () => void) {
      if (type === "visibilitychange") visibilityListeners.add(listener);
    },
    removeEventListener(type: string, listener: () => void) {
      if (type === "visibilitychange") visibilityListeners.delete(listener);
    },
  });

  return {
    setNow: (ms: number) => {
      perfNow = ms;
    },
    setHidden: (next: boolean) => {
      hidden = next;
      visibilityListeners.forEach((listener) => listener());
    },
    step: (now: number) => {
      const entries = [...callbacks.entries()];
      callbacks.clear();
      for (const [, cb] of entries) cb(now);
    },
    pendingCount: () => callbacks.size,
    cancelMock,
    listenerCount: () => visibilityListeners.size,
  };
}

describe("startFrameLoop", () => {
  afterEach(() => {
    unstubAllGlobals();
  });

  it("executes the first frame immediately even when minFrameMs has not elapsed", () => {
    const env = setupEnv(1000);
    const frames: Array<[number, number]> = [];

    const stop = startFrameLoop(
      (dtMs, now) => {
        frames.push([dtMs, now]);
      },
      { minFrameMs: DEFAULT_FRAME_MS }
    );

    expect(env.pendingCount()).toBe(1);
    env.step(1010);

    expect(frames).toEqual([[10, 1010]]);
    expect(env.pendingCount()).toBe(1);
    stop();
  });

  it("throttles subsequent frames with minFrameMs and passes accumulated dtMs", () => {
    const env = setupEnv(1000);
    const frames: Array<[number, number]> = [];

    const stop = startFrameLoop(
      (dtMs, now) => {
        frames.push([dtMs, now]);
      },
      { minFrameMs: DEFAULT_FRAME_MS }
    );

    env.step(1016); // first frame runs immediately
    env.step(1032); // 16 ms < 33 ms -> skipped
    env.step(1048); // 32 ms < 33 ms -> skipped
    env.step(1050); // 34 ms >= 33 ms -> runs with dt = 34

    expect(frames).toEqual([
      [16, 1016],
      [34, 1050],
    ]);
    stop();
  });

  it("runs every frame without throttling when minFrameMs is omitted", () => {
    const env = setupEnv(1000);
    const frames: Array<[number, number]> = [];

    const stop = startFrameLoop((dtMs, now) => {
      frames.push([dtMs, now]);
    });

    env.step(1008);
    env.step(1016);
    env.step(1024);

    expect(frames).toEqual([
      [8, 1008],
      [8, 1016],
      [8, 1024],
    ]);
    stop();
  });

  it("clamps dtMs to maxDtMs when provided and leaves it unclamped otherwise", () => {
    const env = setupEnv(1000);
    const clamped: number[] = [];
    const unclamped: number[] = [];

    const stopClamped = startFrameLoop(
      (dtMs) => {
        clamped.push(dtMs);
      },
      { maxDtMs: 100 }
    );
    const stopUnclamped = startFrameLoop((dtMs) => {
      unclamped.push(dtMs);
    });

    env.step(1016);
    env.step(1516); // 500 ms jump
    env.step(1500); // negative elapsed clamps to 0

    expect(clamped).toEqual([16, 100, 0]);
    expect(unclamped).toEqual([16, 500, 0]);
    stopClamped();
    stopUnclamped();
  });

  it("pauses when hidden and resumes with a reset timestamp so dtMs does not jump", () => {
    const env = setupEnv(1000);
    const frames: Array<[number, number]> = [];

    const stop = startFrameLoop(
      (dtMs, now) => {
        frames.push([dtMs, now]);
      },
      { minFrameMs: DEFAULT_FRAME_MS }
    );

    env.step(1016);
    expect(env.pendingCount()).toBe(1);

    // Tab becomes hidden: pending frame is cancelled.
    env.setHidden(true);
    expect(env.cancelMock).toHaveBeenCalledTimes(1);
    expect(env.pendingCount()).toBe(0);

    // Tab stays hidden for 10 seconds, then becomes visible again.
    env.setNow(11000);
    env.setHidden(false);
    expect(env.pendingCount()).toBe(1);

    // First frame after resume runs immediately with dt measured from resume time.
    env.step(11016);
    expect(frames).toEqual([
      [16, 1016],
      [16, 11016],
    ]);
    stop();
  });

  it("defers scheduling when started while the document is already hidden", () => {
    const env = setupEnv(1000, true);
    const frames: number[] = [];

    const stop = startFrameLoop((dtMs) => {
      frames.push(dtMs);
    });

    expect(env.pendingCount()).toBe(0);

    env.setNow(2000);
    env.setHidden(false);
    expect(env.pendingCount()).toBe(1);

    env.step(2016);
    expect(frames).toEqual([16]);
    stop();
  });

  it("stops the loop and removes visibility listeners when onFrame returns false", () => {
    const env = setupEnv(1000);
    let calls = 0;

    startFrameLoop(() => {
      calls++;
      return calls < 2;
    });

    expect(env.listenerCount()).toBe(1);
    env.step(1016);
    expect(calls).toBe(1);
    expect(env.pendingCount()).toBe(1);

    env.step(1032);
    expect(calls).toBe(2);
    expect(env.pendingCount()).toBe(0);
    expect(env.listenerCount()).toBe(0);

    // Subsequent visibility toggles do not restart a stopped loop.
    env.setHidden(true);
    env.setHidden(false);
    expect(env.pendingCount()).toBe(0);
  });

  it("does not reschedule if stop is called from inside onFrame", () => {
    const env = setupEnv(1000);
    let calls = 0;
    const stop = startFrameLoop(() => {
      calls++;
      stop();
    });

    env.step(1016);
    expect(calls).toBe(1);
    expect(env.pendingCount()).toBe(0);
    expect(env.listenerCount()).toBe(0);
  });

  it("cleans up pending rAF and visibility listener on stop and is idempotent", () => {
    const env = setupEnv(1000);
    const stop = startFrameLoop(() => {});

    expect(env.pendingCount()).toBe(1);
    expect(env.listenerCount()).toBe(1);

    stop();
    expect(env.cancelMock).toHaveBeenCalledTimes(1);
    expect(env.pendingCount()).toBe(0);
    expect(env.listenerCount()).toBe(0);

    // Calling stop a second time is a no-op.
    stop();
    expect(env.cancelMock).toHaveBeenCalledTimes(1);
  });

  it("is SSR-safe when document is undefined", () => {
    let nextId = 1;
    const callbacks = new Map<number, FrameRequestCallback>();
    const cancelMock = mock((id: number) => {
      callbacks.delete(id);
    });

    stubGlobal("document", undefined);
    stubGlobal("performance", { now: () => 500 });
    stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      const id = nextId++;
      callbacks.set(id, cb);
      return id;
    });
    stubGlobal("cancelAnimationFrame", cancelMock);

    const seen: number[] = [];
    const stop = startFrameLoop((dtMs) => {
      seen.push(dtMs);
    });

    expect(callbacks.size).toBe(1);
    const [, cb] = [...callbacks.entries()][0]!;
    callbacks.clear();
    cb(516);
    expect(seen).toEqual([16]);

    stop();
    expect(cancelMock).toHaveBeenCalledTimes(1);
  });

  it("is SSR-safe when both document and requestAnimationFrame are undefined", () => {
    stubGlobal("document", undefined);
    stubGlobal("requestAnimationFrame", undefined);

    const onFrame = mock();
    const stop = startFrameLoop(onFrame);
    expect(onFrame).not.toHaveBeenCalled();
    expect(() => stop()).not.toThrow();
  });
});
