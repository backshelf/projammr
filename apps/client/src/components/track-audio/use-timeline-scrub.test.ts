import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { MouseEvent, PointerEvent } from "react";
import {
  resolveTouchIntent,
  timelineRatioFromClientX,
  timelineYRatioFromClientY,
  useTimelineScrub,
} from "./use-timeline-scrub";

const RECT = {
  left: 0,
  right: 200,
  top: 0,
  bottom: 44,
  width: 200,
  height: 44,
  x: 0,
  y: 0,
  toJSON: () => ({}),
} as DOMRect;

function pointerEvt(overrides: {
  pointerId?: number;
  pointerType?: string;
  button?: number;
  clientX: number;
  clientY?: number;
}): PointerEvent<HTMLElement> {
  return {
    pointerId: overrides.pointerId ?? 1,
    pointerType: overrides.pointerType ?? "touch",
    button: overrides.button ?? 0,
    clientX: overrides.clientX,
    clientY: overrides.clientY ?? 22,
    currentTarget: {
      getBoundingClientRect: () => RECT,
      setPointerCapture: () => {},
      hasPointerCapture: () => false,
      releasePointerCapture: () => {},
    },
  } as unknown as PointerEvent<HTMLElement>;
}

afterEach(cleanup);

describe("use-timeline-scrub", () => {
  it("maps and clamps pointer coordinates to 0..1 and guards zero width", () => {
    const rectX = { left: 100, width: 200 };
    expect(timelineRatioFromClientX(50, rectX)).toBe(0);
    expect(timelineRatioFromClientX(200, rectX)).toBe(0.5);
    expect(timelineRatioFromClientX(400, rectX)).toBe(1);
    expect(timelineRatioFromClientX(50, { left: 0, width: 0 })).toBe(0);

    const rectY = { top: 20, height: 100 };
    expect(timelineYRatioFromClientY(20, rectY)).toBe(0);
    expect(timelineYRatioFromClientY(70, rectY)).toBe(0.5);
    expect(timelineYRatioFromClientY(150, rectY)).toBe(1);
  });

  it("yields vertical touch swipes to scroll, locks horizontal touch drags, and requires 3px for mouse", () => {
    expect(resolveTouchIntent(2, 12, "touch")).toBe("scroll");
    expect(resolveTouchIntent(12, 3, "touch")).toBe("scrub");
    expect(resolveTouchIntent(3, 3, "touch")).toBe("pending");

    expect(resolveTouchIntent(2, 0, "mouse")).toBe("pending");
    expect(resolveTouchIntent(5, 0, "mouse")).toBe("scrub");
  });

  it("tracks dragPos during touch pointermove and commits onSeek once on pointerup", () => {
    const onSeek = mock();
    const { result } = renderHook(() =>
      useTimelineScrub({ durationSeconds: 120, onSeek })
    );

    act(() => {
      result.current.surfaceProps.onPointerDown(
        pointerEvt({ clientX: 40, clientY: 22 })
      );
    });
    expect(result.current.dragPos).toBeNull();
    expect(onSeek).not.toHaveBeenCalled();

    act(() => {
      result.current.surfaceProps.onPointerMove(
        pointerEvt({ clientX: 100, clientY: 22 })
      );
    });
    expect(result.current.dragPos).toEqual({
      ratio: 0.5,
      yRatio: 0.5,
      seconds: 60,
      pointerType: "touch",
    });
    expect(result.current.hover).toBeNull();
    expect(onSeek).not.toHaveBeenCalled();

    act(() => {
      result.current.surfaceProps.onPointerMove(
        pointerEvt({ clientX: 150, clientY: 11 })
      );
    });
    expect(result.current.dragPos).toEqual({
      ratio: 0.75,
      yRatio: 0.25,
      seconds: 90,
      pointerType: "touch",
    });
    expect(onSeek).not.toHaveBeenCalled();

    act(() => {
      result.current.surfaceProps.onPointerUp(
        pointerEvt({ clientX: 150, clientY: 11 })
      );
    });
    expect(onSeek).toHaveBeenCalledTimes(1);
    expect(onSeek).toHaveBeenCalledWith(90);
    expect(result.current.dragPos).toBeNull();

    // Subsequent synthetic click after drag is suppressed.
    act(() => {
      result.current.surfaceProps.onClick({
        detail: 1,
        clientX: 150,
        clientY: 11,
        currentTarget: { getBoundingClientRect: () => RECT },
      } as unknown as MouseEvent<HTMLElement>);
    });
    expect(onSeek).toHaveBeenCalledTimes(1);
  });

  it("clears dragPos without calling onSeek on pointercancel", () => {
    const onSeek = mock();
    const { result } = renderHook(() =>
      useTimelineScrub({ durationSeconds: 120, onSeek })
    );

    act(() => {
      result.current.surfaceProps.onPointerDown(pointerEvt({ clientX: 20 }));
      result.current.surfaceProps.onPointerMove(pointerEvt({ clientX: 100 }));
    });
    expect(result.current.dragPos?.seconds).toBe(60);

    act(() => {
      result.current.surfaceProps.onPointerCancel(pointerEvt({ clientX: 100 }));
    });
    expect(result.current.dragPos).toBeNull();
    expect(onSeek).not.toHaveBeenCalled();
  });

  it("yields vertical touch swipes to scroll without setting dragPos or seeking", () => {
    const onSeek = mock();
    const { result } = renderHook(() =>
      useTimelineScrub({ durationSeconds: 120, onSeek })
    );

    act(() => {
      result.current.surfaceProps.onPointerDown(
        pointerEvt({ clientX: 50, clientY: 20 })
      );
      result.current.surfaceProps.onPointerMove(
        pointerEvt({ clientX: 52, clientY: 40 })
      );
      result.current.surfaceProps.onPointerMove(
        pointerEvt({ clientX: 120, clientY: 44 })
      );
      result.current.surfaceProps.onPointerUp(
        pointerEvt({ clientX: 120, clientY: 44 })
      );
    });

    expect(result.current.dragPos).toBeNull();
    expect(onSeek).not.toHaveBeenCalled();
  });
});
