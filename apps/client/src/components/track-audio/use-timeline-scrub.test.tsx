import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { useRef } from "react";
import { useTimelineScrub, type TimelineHover } from "./use-timeline-scrub";

function stubRaf() {
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancel = globalThis.cancelAnimationFrame;
  let nextId = 1;
  const callbacks = new Map<number, FrameRequestCallback>();

  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    const id = nextId++;
    callbacks.set(id, cb);
    return id;
  }) as typeof requestAnimationFrame;

  globalThis.cancelAnimationFrame = ((id: number) => {
    callbacks.delete(id);
  }) as typeof cancelAnimationFrame;

  return {
    flush() {
      const pending = Array.from(callbacks.values());
      callbacks.clear();
      for (const cb of pending) cb(16);
    },
    pendingCount() {
      return callbacks.size;
    },
    restore() {
      globalThis.requestAnimationFrame = originalRaf;
      globalThis.cancelAnimationFrame = originalCancel;
    },
  };
}

function Harness({
  durationSeconds = 120,
  onSeek,
  onHoverFrame,
  onSurfaceProps,
}: {
  durationSeconds?: number;
  onSeek: (seconds: number) => void;
  onHoverFrame?: (hover: TimelineHover | null) => void;
  onSurfaceProps?: (
    props: ReturnType<typeof useTimelineScrub>["surfaceProps"]
  ) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { surfaceProps } = useTimelineScrub({
    durationSeconds,
    onSeek,
    onHoverFrame,
    surfaceRef: ref,
  });
  onSurfaceProps?.(surfaceProps);
  return <div ref={ref} data-testid="surface" {...surfaceProps} />;
}

afterEach(cleanup);

describe("useTimelineScrub hook", () => {
  it("coalesces multiple pointermoves into one onHoverFrame per animation frame and avoids getBoundingClientRect during move", () => {
    const raf = stubRaf();
    try {
      const onSeek = mock();
      const onHoverFrame = mock();
      const { getByTestId } = render(
        <Harness onSeek={onSeek} onHoverFrame={onHoverFrame} />
      );
      const surface = getByTestId("surface");
      const getRect = mock(() => ({
        left: 100,
        top: 20,
        width: 200,
        height: 80,
      }));
      Object.defineProperty(surface, "getBoundingClientRect", {
        value: getRect,
      });

      fireEvent.pointerEnter(surface, { pointerType: "mouse" });
      expect(getRect).toHaveBeenCalledTimes(1);

      fireEvent.pointerMove(surface, {
        pointerType: "mouse",
        clientX: 120,
        clientY: 40,
      });
      fireEvent.pointerMove(surface, {
        pointerType: "mouse",
        clientX: 150,
        clientY: 60,
      });
      fireEvent.pointerMove(surface, {
        pointerType: "mouse",
        clientX: 200,
        clientY: 60,
      });

      // Zero layout reads during pointermove; at most 1 rAF scheduled.
      expect(getRect).toHaveBeenCalledTimes(1);
      expect(raf.pendingCount()).toBe(1);
      expect(onHoverFrame).toHaveBeenCalledTimes(0);

      raf.flush();
      expect(onHoverFrame).toHaveBeenCalledTimes(1);
      expect(onHoverFrame).toHaveBeenLastCalledWith({
        ratio: 0.5,
        yRatio: 0.5,
        seconds: 60,
      });

      // Leaving clears hover immediately and cancels any pending frame.
      fireEvent.pointerMove(surface, {
        pointerType: "mouse",
        clientX: 250,
        clientY: 40,
      });
      expect(raf.pendingCount()).toBe(1);
      fireEvent.pointerLeave(surface, { pointerType: "mouse" });
      expect(raf.pendingCount()).toBe(0);
      expect(onHoverFrame).toHaveBeenCalledTimes(2);
      expect(onHoverFrame).toHaveBeenLastCalledWith(null);
    } finally {
      raf.restore();
    }
  });

  it("defers drag seek until pointerup and calls onSeek zero times on pointercancel", () => {
    const raf = stubRaf();
    try {
      const onSeek = mock();
      const onHoverFrame = mock();
      const { getByTestId } = render(
        <Harness onSeek={onSeek} onHoverFrame={onHoverFrame} />
      );
      const surface = getByTestId("surface");
      const getRect = mock(() => ({
        left: 0,
        top: 0,
        width: 200,
        height: 40,
      }));
      Object.defineProperty(surface, "getBoundingClientRect", {
        value: getRect,
      });

      // Mouse drag -> commit on pointerup
      fireEvent.pointerDown(surface, {
        pointerId: 1,
        pointerType: "mouse",
        button: 0,
        clientX: 20,
        clientY: 20,
      });
      expect(getRect).toHaveBeenCalledTimes(1);

      fireEvent.pointerMove(surface, {
        pointerId: 1,
        pointerType: "mouse",
        clientX: 60,
        clientY: 20,
      });
      fireEvent.pointerMove(surface, {
        pointerId: 1,
        pointerType: "mouse",
        clientX: 100,
        clientY: 20,
      });
      // No live seeks during drag and no getBoundingClientRect during move.
      expect(onSeek).toHaveBeenCalledTimes(0);
      expect(getRect).toHaveBeenCalledTimes(1);

      fireEvent.pointerUp(surface, {
        pointerId: 1,
        pointerType: "mouse",
        clientX: 150,
        clientY: 20,
      });
      expect(onSeek).toHaveBeenCalledTimes(1);
      expect(onSeek).toHaveBeenCalledWith(90);

      // Trailing click after drag scrub is suppressed.
      fireEvent.click(surface, { clientX: 150, detail: 1 });
      expect(onSeek).toHaveBeenCalledTimes(1);

      // Drag cancelled via pointercancel -> zero seeks.
      onSeek.mockClear();
      fireEvent.pointerDown(surface, {
        pointerId: 2,
        pointerType: "mouse",
        button: 0,
        clientX: 20,
        clientY: 20,
      });
      fireEvent.pointerMove(surface, {
        pointerId: 2,
        pointerType: "mouse",
        clientX: 120,
        clientY: 20,
      });
      fireEvent.pointerCancel(surface, {
        pointerId: 2,
        pointerType: "mouse",
        clientX: 120,
        clientY: 20,
      });
      expect(onSeek).toHaveBeenCalledTimes(0);
    } finally {
      raf.restore();
    }
  });

  it("invalidates cached DOMRect when ResizeObserver fires", () => {
    const raf = stubRaf();
    const originalRO = globalThis.ResizeObserver;
    let resizeCallback: ResizeObserverCallback | null = null;
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallback = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver =
      MockResizeObserver as unknown as typeof ResizeObserver;

    try {
      const onHoverFrame = mock();
      const { getByTestId } = render(
        <Harness onSeek={mock()} onHoverFrame={onHoverFrame} />
      );
      const surface = getByTestId("surface");
      let width = 100;
      const getRect = mock(() => ({
        left: 0,
        top: 0,
        width,
        height: 40,
      }));
      Object.defineProperty(surface, "getBoundingClientRect", {
        value: getRect,
      });

      fireEvent.pointerEnter(surface, { pointerType: "mouse" });
      expect(getRect).toHaveBeenCalledTimes(1);

      fireEvent.pointerMove(surface, {
        pointerType: "mouse",
        clientX: 50,
        clientY: 20,
      });
      raf.flush();
      expect(onHoverFrame).toHaveBeenLastCalledWith({
        ratio: 0.5,
        yRatio: 0.5,
        seconds: 60,
      });

      // Resize the element and notify observer; next move refreshes the cache.
      width = 200;
      resizeCallback?.([], {} as ResizeObserver);

      fireEvent.pointerMove(surface, {
        pointerType: "mouse",
        clientX: 50,
        clientY: 20,
      });
      expect(getRect).toHaveBeenCalledTimes(2);
      raf.flush();
      expect(onHoverFrame).toHaveBeenLastCalledWith({
        ratio: 0.25,
        yRatio: 0.5,
        seconds: 30,
      });
    } finally {
      globalThis.ResizeObserver = originalRO;
      raf.restore();
    }
  });

  it("keeps surfaceProps pointer handlers stable when onSeek and onHoverFrame identities change", () => {
    const captured: ReturnType<typeof useTimelineScrub>["surfaceProps"][] = [];
    const { rerender } = render(
      <Harness
        onSeek={() => {}}
        onHoverFrame={() => {}}
        onSurfaceProps={(props) => captured.push(props)}
      />
    );
    rerender(
      <Harness
        onSeek={() => {}}
        onHoverFrame={() => {}}
        onSurfaceProps={(props) => captured.push(props)}
      />
    );

    expect(captured.length).toBe(2);
    expect(captured[0]!.onPointerMove).toBe(captured[1]!.onPointerMove);
    expect(captured[0]!.onPointerDown).toBe(captured[1]!.onPointerDown);
    expect(captured[0]!.onPointerUp).toBe(captured[1]!.onPointerUp);
    expect(captured[0]!.onPointerEnter).toBe(captured[1]!.onPointerEnter);
    expect(captured[0]!.onPointerLeave).toBe(captured[1]!.onPointerLeave);
    expect(captured[0]!.onClick).toBe(captured[1]!.onClick);
  });
});
