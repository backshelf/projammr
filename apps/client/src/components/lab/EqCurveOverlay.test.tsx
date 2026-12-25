import { EqCurveOverlay } from "@/components/lab/EqCurveOverlay";
import { DEFAULT_LAB, type EqBand } from "@/lib/dsp/lab-settings";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

afterEach(cleanup);

function makeBands(): EqBand[] {
  return DEFAULT_LAB.rack.eq.bands.map((b) => ({ ...b }));
}

describe("EqCurveOverlay", () => {
  it("renders touch-none handles so touch drags do not scroll the page", () => {
    const bands = makeBands();
    render(<EqCurveOverlay bands={bands} onChangeBand={() => {}} />);

    const handles = screen.getAllByRole("slider");
    expect(handles.length).toBeGreaterThan(0);
    for (const handle of handles) {
      expect(handle.className).toContain("touch-none");
      expect(handle.className).toContain("hit-target-24");
      expect(handle.className).toContain("coarse:after:-inset-3.5");
    }

    const dbLabel = screen.getByText("+12");
    expect(dbLabel.className).toContain("text-ink-faint");
    expect(dbLabel.className).not.toContain("text-ink-faint/");
  });

  it("adjusts Q on wheel over a handle", () => {
    const bands = makeBands();
    const onChangeBand = mock();
    render(<EqCurveOverlay bands={bands} onChangeBand={onChangeBand} />);

    const handle = screen.getByRole("slider", { name: "EQ band 2" });
    fireEvent.wheel(handle, { deltaY: -120 });

    expect(onChangeBand).toHaveBeenCalledTimes(1);
    const [index, patch] = onChangeBand.mock.calls[0]!;
    expect(index).toBe(1);
    expect(patch.q).toBeGreaterThan(bands[1]!.q);
  });

  it("resets a band on handle double-click without bubbling to overlay", () => {
    const bands = makeBands();
    bands[1] = { ...bands[1]!, gainDb: 6.5, q: 3.2 };
    const onChangeBand = mock();
    render(<EqCurveOverlay bands={bands} onChangeBand={onChangeBand} />);

    const handle = screen.getByRole("slider", { name: "EQ band 2" });
    fireEvent.doubleClick(handle);

    expect(onChangeBand).toHaveBeenCalledTimes(1);
    expect(onChangeBand).toHaveBeenCalledWith(1, {
      gainDb: 0,
      q: DEFAULT_LAB.rack.eq.bands[1]!.q,
    });
  });

  it("adds a peaking band on overlay double-click when a slot is free", () => {
    const bands = makeBands();
    const onChangeBand = mock();
    const { container } = render(
      <EqCurveOverlay bands={bands} onChangeBand={onChangeBand} />
    );

    const overlay = container.firstElementChild as HTMLElement;
    overlay.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 400,
        height: 112,
        right: 400,
        bottom: 112,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    fireEvent.doubleClick(overlay, { clientX: 200, clientY: 28 });

    expect(onChangeBand).toHaveBeenCalledTimes(1);
    const [index, patch] = onChangeBand.mock.calls[0]!;
    expect(index).toBe(0);
    expect(patch.kind).toBe("peaking");
    expect(patch.gainDb).toBeCloseTo(9, 1);
  });

  it("caches DOMRect on pointerdown, coalesces pointermove to rAF, and flushes on pointerup", () => {
    const rafCallbacks: FrameRequestCallback[] = [];
    const origRaf = globalThis.requestAnimationFrame;
    const origCancelRaf = globalThis.cancelAnimationFrame;
    let nextId = 1;
    const activeIds = new Map<number, FrameRequestCallback>();
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      const id = nextId++;
      activeIds.set(id, cb);
      rafCallbacks.push(cb);
      return id;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((id: number) => {
      activeIds.delete(id);
    }) as typeof cancelAnimationFrame;

    try {
      const bands = makeBands();
      const onChangeBand = mock();
      const onCommitBand = mock();
      const { container } = render(
        <EqCurveOverlay
          bands={bands}
          onChangeBand={onChangeBand}
          onCommitBand={onCommitBand}
        />
      );

      const overlay = container.firstElementChild as HTMLElement;
      const getRect = mock(
        () =>
          ({
            left: 0,
            top: 0,
            width: 400,
            height: 112,
            right: 400,
            bottom: 112,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          }) as DOMRect
      );
      overlay.getBoundingClientRect = getRect;

      const handle = screen.getByRole("slider", { name: "EQ band 2" });
      handle.setPointerCapture = mock();

      fireEvent.pointerDown(handle, {
        pointerId: 1,
        clientX: 100,
        clientY: 56,
      });
      expect(getRect).toHaveBeenCalledTimes(1);

      // Multiple pointermove events in the same frame perform zero layout reads
      // and schedule only one animation frame.
      fireEvent.pointerMove(handle, {
        pointerId: 1,
        clientX: 150,
        clientY: 40,
      });
      fireEvent.pointerMove(handle, {
        pointerId: 1,
        clientX: 200,
        clientY: 28,
      });
      expect(getRect).toHaveBeenCalledTimes(1);
      expect(onChangeBand).not.toHaveBeenCalled();
      expect(activeIds.size).toBe(1);

      // Flushing the animation frame emits once with the latest coordinates.
      const [frameId, frameCb] = Array.from(activeIds.entries())[0]!;
      activeIds.delete(frameId);
      frameCb(16);
      expect(getRect).toHaveBeenCalledTimes(1);
      expect(onChangeBand).toHaveBeenCalledTimes(1);
      const [idx1, patch1, opts1] = onChangeBand.mock.calls[0]!;
      expect(idx1).toBe(1);
      expect(patch1.gainDb).toBeCloseTo(9, 1);
      expect(opts1).toEqual({ coalesce: true });

      // Another move followed by pointerup before the frame fires cancels the
      // rAF and flushes synchronously with coalesce: false.
      fireEvent.pointerMove(handle, {
        pointerId: 1,
        clientX: 200,
        clientY: 84,
      });
      expect(activeIds.size).toBe(1);
      fireEvent.pointerUp(handle, { pointerId: 1 });
      expect(activeIds.size).toBe(0);
      expect(onChangeBand).toHaveBeenCalledTimes(2);
      const [, patch2, opts2] = onChangeBand.mock.calls[1]!;
      expect(patch2.gainDb).toBeCloseTo(-9, 1);
      expect(opts2).toEqual({ coalesce: false });
      expect(onCommitBand).not.toHaveBeenCalled();

      // Releasing when no unapplied move remains calls onCommitBand to flush the store.
      fireEvent.pointerDown(handle, {
        pointerId: 2,
        clientX: 200,
        clientY: 56,
      });
      fireEvent.pointerUp(handle, { pointerId: 2 });
      expect(onCommitBand).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancelRaf;
    }
  });

  it("invalidates cached rect on ResizeObserver and preserves shift-drag Q and arrow key nudging", () => {
    const activeIds = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    const origRaf = globalThis.requestAnimationFrame;
    const origCancelRaf = globalThis.cancelAnimationFrame;
    const origRO = globalThis.ResizeObserver;
    const resizeCallbacks: ResizeObserverCallback[] = [];

    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      const id = nextId++;
      activeIds.set(id, cb);
      return id;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((id: number) => {
      activeIds.delete(id);
    }) as typeof cancelAnimationFrame;
    globalThis.ResizeObserver = class {
      constructor(cb: ResizeObserverCallback) {
        resizeCallbacks.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;

    try {
      const bands = makeBands();
      const onChangeBand = mock();
      const { container } = render(
        <EqCurveOverlay bands={bands} onChangeBand={onChangeBand} />
      );

      const overlay = container.firstElementChild as HTMLElement;
      let width = 400;
      const getRect = mock(
        () =>
          ({
            left: 0,
            top: 0,
            width,
            height: 112,
            right: width,
            bottom: 112,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          }) as DOMRect
      );
      overlay.getBoundingClientRect = getRect;

      const handle = screen.getByRole("slider", { name: "EQ band 2" });
      handle.setPointerCapture = mock();

      fireEvent.pointerDown(handle, {
        pointerId: 1,
        clientX: 100,
        clientY: 56,
      });
      expect(getRect).toHaveBeenCalledTimes(1);

      // Resize mid-drag invalidates the cached rect.
      width = 800;
      for (const cb of resizeCallbacks) cb([], {} as ResizeObserver);

      fireEvent.pointerMove(handle, {
        pointerId: 1,
        clientX: 400,
        clientY: 28,
        shiftKey: true,
      });
      const [frameId, frameCb] = Array.from(activeIds.entries())[0]!;
      activeIds.delete(frameId);
      frameCb(16);
      expect(getRect).toHaveBeenCalledTimes(2);
      expect(onChangeBand).toHaveBeenCalledTimes(1);
      expect(onChangeBand.mock.calls[0]![1]).toHaveProperty("q");

      fireEvent.pointerUp(handle, { pointerId: 1 });

      // Arrow keys remain discrete synchronous nudges.
      fireEvent.keyDown(handle, { key: "ArrowUp" });
      expect(onChangeBand).toHaveBeenCalledTimes(2);
      expect(onChangeBand.mock.calls[1]![1].gainDb).toBeGreaterThan(
        bands[1]!.gainDb
      );
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancelRaf;
      globalThis.ResizeObserver = origRO;
    }
  });

  it("notifies onSelectBand on handle tap and keeps data-selected when controlled", () => {
    const bands = makeBands();
    const onSelectBand = mock();
    const { rerender } = render(
      <EqCurveOverlay
        bands={bands}
        selectedIndex={null}
        onSelectBand={onSelectBand}
        onChangeBand={() => {}}
      />
    );

    const handle = screen.getByRole("slider", { name: "EQ band 2" });
    handle.setPointerCapture = () => {};
    fireEvent.pointerDown(handle, { pointerId: 1, pointerType: "touch" });
    fireEvent.pointerUp(handle, { pointerId: 1, pointerType: "touch" });

    expect(onSelectBand).toHaveBeenCalledWith(1);

    rerender(
      <EqCurveOverlay
        bands={bands}
        selectedIndex={1}
        onSelectBand={onSelectBand}
        onChangeBand={() => {}}
      />
    );
    expect(
      screen
        .getByRole("slider", { name: "EQ band 2" })
        .hasAttribute("data-selected")
    ).toBe(true);
  });

  it("resets gain and Q on Delete, Backspace, and 0 keys", () => {
    const bands = makeBands();
    bands[1] = { ...bands[1]!, gainDb: 6.5, q: 3.2 };
    const onChangeBand = mock();
    render(<EqCurveOverlay bands={bands} onChangeBand={onChangeBand} />);

    const handle = screen.getByRole("slider", { name: "EQ band 2" });
    for (const key of ["Delete", "Backspace", "0"]) {
      onChangeBand.mockClear();
      fireEvent.keyDown(handle, { key });
      expect(onChangeBand).toHaveBeenCalledTimes(1);
      expect(onChangeBand).toHaveBeenCalledWith(1, {
        gainDb: 0,
        q: DEFAULT_LAB.rack.eq.bands[1]!.q,
      });
    }
  });

  it("adjusts Q with [ and ] keys while preserving Shift+Arrow fine gain/Hz stepping", () => {
    const bands = makeBands();
    bands[1] = { ...bands[1]!, hz: 1000, gainDb: 2, q: 1.5 };
    const onChangeBand = mock();
    render(<EqCurveOverlay bands={bands} onChangeBand={onChangeBand} />);

    const handle = screen.getByRole("slider", { name: "EQ band 2" });

    fireEvent.keyDown(handle, { key: "[" });
    expect(onChangeBand.mock.calls[0]![0]).toBe(1);
    expect(onChangeBand.mock.calls[0]![1].q).toBeLessThan(1.5);

    fireEvent.keyDown(handle, { key: "]" });
    expect(onChangeBand.mock.calls[1]![0]).toBe(1);
    expect(onChangeBand.mock.calls[1]![1].q).toBeGreaterThan(1.5);

    fireEvent.keyDown(handle, { key: "}", shiftKey: true });
    expect(onChangeBand.mock.calls[2]![1].q).toBeGreaterThan(1.5);
    expect(onChangeBand.mock.calls[2]![1].q).toBeLessThan(
      onChangeBand.mock.calls[1]![1].q
    );

    fireEvent.keyDown(handle, { key: "ArrowUp", shiftKey: true });
    expect(onChangeBand.mock.calls[3]).toEqual([1, { gainDb: 2.1 }]);

    fireEvent.keyDown(handle, { key: "ArrowRight", shiftKey: true });
    expect(onChangeBand.mock.calls[4]![0]).toBe(1);
    expect(onChangeBand.mock.calls[4]![1].hz).toBeGreaterThan(1000);
  });

  it("guards pass filters against gain stepping and updates aria-valuetext for Q", () => {
    const bands = makeBands();
    bands[1] = { kind: "highPass", hz: 120, gainDb: 0, q: 0.7 };
    const onChangeBand = mock();
    const { rerender } = render(
      <EqCurveOverlay bands={bands} onChangeBand={onChangeBand} />
    );

    const handle = screen.getByRole("slider", { name: "EQ band 2" });
    expect(handle.getAttribute("aria-valuetext")).toBe("120 Hz · Q 0.7");

    fireEvent.keyDown(handle, { key: "ArrowUp" });
    expect(onChangeBand).not.toHaveBeenCalled();

    fireEvent.keyDown(handle, { key: "]" });
    expect(onChangeBand).toHaveBeenCalledTimes(1);
    const nextQ = onChangeBand.mock.calls[0]![1].q as number;
    expect(nextQ).toBeGreaterThan(0.7);

    const updated = bands.map((b, i) => (i === 1 ? { ...b, q: nextQ } : b));
    rerender(<EqCurveOverlay bands={updated} onChangeBand={onChangeBand} />);
    expect(handle.getAttribute("aria-valuetext")).toBe(
      `120 Hz · Q ${nextQ.toFixed(1)}`
    );
  });
});
