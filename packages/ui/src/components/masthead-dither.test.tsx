import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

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
});
