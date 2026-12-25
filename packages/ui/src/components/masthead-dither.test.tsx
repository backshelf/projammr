import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, jest, mock } from "bun:test";
import { RESIZE_SETTLE_MS } from "../lib/resize-observer";

import { MastheadDither } from "./masthead-dither";

describe("MastheadDither", () => {
  afterEach(() => {
    cleanup();
    document.documentElement.removeAttribute("data-dither");
  });

  it("renders a hidden decorative canvas by default", () => {
    const { container } = render(<MastheadDither imageUrl={null} />);
    const canvas = container.querySelector("canvas");
    expect(canvas).not.toBeNull();
    expect(canvas?.getAttribute("aria-hidden")).toBe("true");
    expect(canvas?.getAttribute("data-slot")).toBe("masthead-dither");
  });

  it("unmounts completely when data-dither is off", () => {
    document.documentElement.setAttribute("data-dither", "off");
    const { container } = render(<MastheadDither imageUrl={null} />);
    expect(container.querySelector("canvas")).toBeNull();
  });

  it("fills the full viewport when fullBleed is enabled", () => {
    const { container } = render(<MastheadDither imageUrl={null} fullBleed />);
    const canvas = container.querySelector("canvas");
    expect(canvas?.className).toContain("inset-0");
    expect(canvas?.className).toContain("h-full");
    expect(canvas?.hasAttribute("data-full-bleed")).toBe(true);
  });

  it("samples pre-computed bands without a Web Audio analyser when playing and active, and pauses when inactive", () => {
    const originalRaf = window.requestAnimationFrame;
    const originalCancel = window.cancelAnimationFrame;
    const frames: FrameRequestCallback[] = [];
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    }) as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame =
      (() => {}) as typeof window.cancelAnimationFrame;

    const sampleBands = mock(() => ({ bass: 0.8, mid: 0.5, high: 0.3 }));
    try {
      const { rerender } = render(
        <MastheadDither
          imageUrl={null}
          sampleBands={sampleBands}
          playing
          active
        />
      );
      expect(frames.length).toBeGreaterThan(0);
      frames[0]!(performance.now() + 50);
      expect(sampleBands).toHaveBeenCalledTimes(1);

      const beforePause = frames.length;
      rerender(
        <MastheadDither
          imageUrl={null}
          sampleBands={sampleBands}
          playing
          active={false}
        />
      );
      expect(frames.length).toBe(beforePause);
    } finally {
      window.requestAnimationFrame = originalRaf;
      window.cancelAnimationFrame = originalCancel;
    }
  });

  it("cancels rAF and stops sampling bands while off-screen and resumes on re-entry", () => {
    const originalRaf = window.requestAnimationFrame;
    const originalCancel = window.cancelAnimationFrame;
    const originalIO = window.IntersectionObserver;
    const frames = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    let ioCallback: IntersectionObserverCallback | null = null;

    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      const id = nextId++;
      frames.set(id, cb);
      return id;
    }) as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame = ((id: number) => {
      frames.delete(id);
    }) as typeof window.cancelAnimationFrame;
    window.IntersectionObserver = class {
      constructor(cb: IntersectionObserverCallback) {
        ioCallback = cb;
      }
      observe() {}
      disconnect() {}
      unobserve() {}
      takeRecords() {
        return [];
      }
      root = null;
      rootMargin = "";
      thresholds = [];
    } as unknown as typeof window.IntersectionObserver;

    const sampleBands = mock(() => ({ bass: 0.7, mid: 0.4, high: 0.2 }));
    try {
      render(
        <MastheadDither
          imageUrl={null}
          sampleBands={sampleBands}
          playing
          active
        />
      );
      expect(frames.size).toBe(1);

      // Scrolling off-screen cancels the pending rAF so zero frames tick.
      ioCallback!(
        [{ isIntersecting: false } as IntersectionObserverEntry],
        {} as IntersectionObserver
      );
      expect(frames.size).toBe(0);

      // Re-entering viewport schedules rAF again.
      ioCallback!(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver
      );
      expect(frames.size).toBe(1);
    } finally {
      window.requestAnimationFrame = originalRaf;
      window.cancelAnimationFrame = originalCancel;
      window.IntersectionObserver = originalIO;
    }
  });

  it("coalesces rapid ResizeObserver width changes into one settled style read and canvas redraw", () => {
    jest.useFakeTimers();
    const originalRO = window.ResizeObserver;
    const originalGetComputedStyle = window.getComputedStyle;
    let roCallback: ResizeObserverCallback | null = null;

    window.ResizeObserver = class {
      constructor(cb: ResizeObserverCallback) {
        roCallback = cb;
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof window.ResizeObserver;

    const getComputedStyleSpy = mock((el: Element) =>
      originalGetComputedStyle.call(window, el)
    );
    window.getComputedStyle =
      getComputedStyleSpy as unknown as typeof window.getComputedStyle;

    try {
      render(<MastheadDither imageUrl={null} />);

      // Initial mount draws synchronously once.
      const callsAfterMount = getComputedStyleSpy.mock.calls.length;
      expect(callsAfterMount).toBeGreaterThan(0);

      // First non-zero resize paints immediately.
      roCallback!(
        [
          {
            contentRect: { width: 600, height: 220 } as DOMRectReadOnly,
          } as ResizeObserverEntry,
        ],
        {} as ResizeObserver
      );
      const callsAfterInitialSize = getComputedStyleSpy.mock.calls.length;
      expect(callsAfterInitialSize).toBeGreaterThan(callsAfterMount);

      // Rapid width changes during a drag do not trigger intermediate style reads/redraws.
      for (const width of [640, 680, 720, 760, 800]) {
        roCallback!(
          [
            {
              contentRect: { width, height: 220 } as DOMRectReadOnly,
            } as ResizeObserverEntry,
          ],
          {} as ResizeObserver
        );
        jest.advanceTimersByTime(30);
      }
      expect(getComputedStyleSpy.mock.calls.length).toBe(callsAfterInitialSize);

      // Once resize settles, syncStyleAndDraw runs exactly once.
      jest.advanceTimersByTime(RESIZE_SETTLE_MS);
      expect(getComputedStyleSpy.mock.calls.length).toBe(
        callsAfterInitialSize + 1
      );
    } finally {
      jest.useRealTimers();
      window.ResizeObserver = originalRO;
      window.getComputedStyle = originalGetComputedStyle;
    }
  });
});
