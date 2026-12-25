import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { afterEach, describe, expect, it, jest, mock } from "bun:test";
import {
  observeDebouncedResize,
  RESIZE_SETTLE_MS,
  type ElementSize,
} from "./resize-observer";

function createFakeResizeObserver() {
  let callback: ResizeObserverCallback | null = null;
  const disconnect = mock();

  class FakeResizeObserver {
    constructor(cb: ResizeObserverCallback) {
      callback = cb;
    }
    observe() {}
    unobserve() {}
    disconnect() {
      disconnect();
    }
  }

  stubGlobal("ResizeObserver", FakeResizeObserver);

  return {
    disconnect,
    trigger(width: number, height: number) {
      callback?.(
        [
          {
            contentRect: { width, height } as DOMRectReadOnly,
          } as ResizeObserverEntry,
        ],
        {} as ResizeObserver
      );
    },
  };
}

describe("observeDebouncedResize", () => {
  afterEach(() => {
    jest.useRealTimers();
    unstubAllGlobals();
  });

  it("emits non-zero initial size synchronously and skips duplicate initial ResizeObserver delivery", () => {
    jest.useFakeTimers();
    const ro = createFakeResizeObserver();
    const el = document.createElement("div");
    el.getBoundingClientRect = () => ({ width: 640, height: 120 }) as DOMRect;

    const sizes: ElementSize[] = [];
    const stop = observeDebouncedResize(el, (size) => sizes.push(size));

    expect(sizes).toEqual([{ width: 640, height: 120 }]);

    ro.trigger(640, 120);
    jest.advanceTimersByTime(RESIZE_SETTLE_MS * 2);
    expect(sizes).toEqual([{ width: 640, height: 120 }]);

    stop();
    expect(ro.disconnect).toHaveBeenCalledTimes(1);
  });

  it("emits the first non-zero ResizeObserver entry immediately when mounted at 0x0, then coalesces rapid bursts", () => {
    jest.useFakeTimers();
    const ro = createFakeResizeObserver();
    const el = document.createElement("div");
    el.getBoundingClientRect = () => ({ width: 0, height: 0 }) as DOMRect;

    const sizes: ElementSize[] = [];
    const stop = observeDebouncedResize(el, (size) => sizes.push(size));

    expect(sizes).toEqual([]);

    // First non-zero observation paints immediately without waiting for debounce.
    ro.trigger(500, 100);
    expect(sizes).toEqual([{ width: 500, height: 100 }]);

    // Rapid resize burst coalesces into one trailing update.
    ro.trigger(540, 100);
    jest.advanceTimersByTime(40);
    ro.trigger(610, 100);
    jest.advanceTimersByTime(40);
    ro.trigger(720, 100);
    expect(sizes).toEqual([{ width: 500, height: 100 }]);

    jest.advanceTimersByTime(RESIZE_SETTLE_MS);
    expect(sizes).toEqual([
      { width: 500, height: 100 },
      { width: 720, height: 100 },
    ]);

    stop();
  });

  it("cancels pending debounced callbacks on cleanup", () => {
    jest.useFakeTimers();
    const ro = createFakeResizeObserver();
    const el = document.createElement("div");
    el.getBoundingClientRect = () => ({ width: 400, height: 80 }) as DOMRect;

    const sizes: ElementSize[] = [];
    const stop = observeDebouncedResize(el, (size) => sizes.push(size));

    ro.trigger(800, 80);
    stop();
    jest.advanceTimersByTime(RESIZE_SETTLE_MS * 2);

    expect(sizes).toEqual([{ width: 400, height: 80 }]);
  });
});
