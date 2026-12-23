"use client";

import { clampPosition } from "@/components/music-player/scrub-math";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";

export type TimelineHover = {
  /** Normalized horizontal position in `[0, 1]`. */
  ratio: number;
  /** Normalized vertical position in `[0, 1]` (0 = top, 1 = bottom). */
  yRatio: number;
  /** Time position in seconds. */
  seconds: number;
};

export type TimelineDrag = TimelineHover & {
  pointerType: string;
};

function clampRatio(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function timelineRatioFromClientX(
  clientX: number,
  rect: Pick<DOMRect, "left" | "width">
): number {
  if (rect.width <= 0) return 0;
  return clampRatio((clientX - rect.left) / rect.width);
}

export function timelineYRatioFromClientY(
  clientY: number,
  rect: Pick<DOMRect, "top" | "height">
): number {
  if (rect.height <= 0) return 0;
  return clampRatio((clientY - rect.top) / rect.height);
}

export type TouchIntent = "pending" | "scrub" | "scroll";

/** Classifies a pointer move against its initial press coordinates. */
export function resolveTouchIntent(
  dx: number,
  dy: number,
  pointerType: string
): TouchIntent {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (pointerType === "mouse") {
    return absX > 3 ? "scrub" : "pending";
  }
  if (absY > 8 && absY > absX) return "scroll";
  if (absX > 6 && absX > absY * 1.2) return "scrub";
  return "pending";
}

type DragState = {
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  intent: TouchIntent;
};

/**
 * Shared timeline scrub + `fine:` hover hook for `TrackWaveform` and `StripRow`.
 *
 * - Supports click-to-seek and mouse/touch drag scrubbing (`touch-pan-y` yields
 *   vertical swipes to page scroll while horizontal drags capture, preview via
 *   `dragPos`, commit `onSeek` once on `pointerup`, and roll back without
 *   seeking on `pointercancel`).
 * - Coalesces `fine:` (mouse) hover updates to at most one `onHoverFrame`
 *   callback per animation frame and caches the surface `DOMRect` across
 *   pointer moves so hovering triggers zero React re-renders and zero per-move
 *   layout reads.
 */
export function useTimelineScrub({
  durationSeconds,
  onSeek,
  onHoverFrame,
  surfaceRef,
}: {
  durationSeconds: number;
  onSeek: (seconds: number) => void;
  onHoverFrame?: (hover: TimelineHover | null) => void;
  surfaceRef?: RefObject<HTMLElement | null>;
}) {
  const onSeekRef = useLatestRef(onSeek);
  const onHoverFrameRef = useLatestRef(onHoverFrame);

  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const [dragPos, setDragPos] = useState<TimelineDrag | null>(null);
  const rectRef = useRef<DOMRect | null>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const observedElRef = useRef<HTMLElement | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const pendingHoverRef = useRef<TimelineHover | null>(null);

  useEffect(() => {
    const el = surfaceRef?.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      rectRef.current = null;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [surfaceRef]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      resizeObserverRef.current?.disconnect();
      resizeObserverRef.current = null;
      observedElRef.current = null;
    };
  }, []);

  const observeSurface = useCallback((el: HTMLElement) => {
    if (observedElRef.current === el) return;
    resizeObserverRef.current?.disconnect();
    observedElRef.current = el;
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const cached = rectRef.current;
      if (!cached) return;
      if (entry) {
        const box = entry.borderBoxSize?.[0];
        const width = box ? box.inlineSize : entry.contentRect?.width;
        const height = box ? box.blockSize : entry.contentRect?.height;
        if (
          width !== undefined &&
          height !== undefined &&
          Math.abs(width - cached.width) < 0.5 &&
          Math.abs(height - cached.height) < 0.5
        ) {
          return;
        }
      }
      rectRef.current = null;
    });
    observer.observe(el);
    resizeObserverRef.current = observer;
  }, []);

  const cacheRect = useCallback(
    (el: HTMLElement) => {
      rectRef.current = el.getBoundingClientRect();
      if (!surfaceRef) observeSurface(el);
    },
    [surfaceRef, observeSurface]
  );

  const getCachedRect = useCallback(
    (el: HTMLElement): DOMRect => {
      if (!rectRef.current) {
        cacheRect(el);
      }
      return rectRef.current!;
    },
    [cacheRect]
  );

  const positionFromPointer = useCallback(
    (clientX: number, clientY: number, rect: DOMRect): TimelineHover => {
      const ratio = timelineRatioFromClientX(clientX, rect);
      const yRatio = timelineYRatioFromClientY(clientY, rect);
      return { ratio, yRatio, seconds: clampPosition(ratio, durationSeconds) };
    },
    [durationSeconds]
  );

  const seekAtClientX = useCallback(
    (clientX: number, rect: DOMRect) => {
      if (durationSeconds <= 0) return;
      const ratio = timelineRatioFromClientX(clientX, rect);
      onSeekRef.current(clampPosition(ratio, durationSeconds));
    },
    [durationSeconds, onSeekRef]
  );

  const flushHover = useCallback(() => {
    rafIdRef.current = null;
    onHoverFrameRef.current?.(pendingHoverRef.current);
  }, [onHoverFrameRef]);

  const scheduleHover = useCallback(
    (clientX: number, clientY: number, rect: DOMRect) => {
      if (durationSeconds <= 0) return;
      pendingHoverRef.current = positionFromPointer(clientX, clientY, rect);
      if (rafIdRef.current === null) {
        rafIdRef.current = requestAnimationFrame(flushHover);
      }
    },
    [durationSeconds, positionFromPointer, flushHover]
  );

  const clearHover = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    pendingHoverRef.current = null;
    onHoverFrameRef.current?.(null);
  }, [onHoverFrameRef]);

  const onPointerEnter = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (durationSeconds <= 0) return;
      cacheRect(event.currentTarget);
    },
    [durationSeconds, cacheRect]
  );

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (durationSeconds <= 0) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      cacheRect(event.currentTarget);
      suppressClickRef.current = false;
      dragRef.current = {
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        startX: event.clientX,
        startY: event.clientY,
        intent: "pending",
      };
    },
    [durationSeconds, cacheRect]
  );

  const onPointerMove = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (durationSeconds <= 0) return;
      const drag = dragRef.current;

      if (drag && drag.pointerId === event.pointerId) {
        if (drag.intent === "scroll") return;
        if (drag.intent === "pending") {
          const nextIntent = resolveTouchIntent(
            event.clientX - drag.startX,
            event.clientY - drag.startY,
            drag.pointerType
          );
          drag.intent = nextIntent;
          if (nextIntent === "scroll") return;
          if (nextIntent === "scrub") {
            try {
              event.currentTarget.setPointerCapture(event.pointerId);
            } catch {
              // Synthetic test events may lack an active pointer capture target.
            }
          }
        }
        if (drag.intent === "scrub") {
          const rect = getCachedRect(event.currentTarget);
          const pos = positionFromPointer(event.clientX, event.clientY, rect);
          setDragPos({ ...pos, pointerType: drag.pointerType });
          if (drag.pointerType === "mouse") {
            scheduleHover(event.clientX, event.clientY, rect);
          }
        }
        return;
      }

      if (event.pointerType === "mouse") {
        scheduleHover(
          event.clientX,
          event.clientY,
          getCachedRect(event.currentTarget)
        );
      }
    },
    [durationSeconds, getCachedRect, positionFromPointer, scheduleHover]
  );

  const endDrag = useCallback(
    (event: PointerEvent<HTMLElement>, commitSeek: boolean) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const rect =
        rectRef.current ?? event.currentTarget.getBoundingClientRect();
      if (drag.intent === "scrub") {
        suppressClickRef.current = true;
        if (commitSeek) {
          seekAtClientX(event.clientX, rect);
        }
        setDragPos(null);
        try {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        } catch {
          // Ignore if already released.
        }
        const outside =
          event.clientX < rect.left ||
          event.clientX > rect.left + rect.width ||
          event.clientY < rect.top ||
          event.clientY > rect.top + rect.height;
        if (!commitSeek || outside) {
          clearHover();
        }
      }
      dragRef.current = null;
      rectRef.current = null;
    },
    [seekAtClientX, clearHover]
  );

  const onPointerUp = useCallback(
    (event: PointerEvent<HTMLElement>) => endDrag(event, true),
    [endDrag]
  );

  const onPointerCancel = useCallback(
    (event: PointerEvent<HTMLElement>) => endDrag(event, false),
    [endDrag]
  );

  const onPointerLeave = useCallback(() => {
    if (dragRef.current?.intent !== "scrub") {
      rectRef.current = null;
      clearHover();
    }
  }, [clearHover]);

  const onClick = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      if (suppressClickRef.current) {
        suppressClickRef.current = false;
        return;
      }
      if (durationSeconds <= 0) return;
      // Keyboard activation on a `<button>` carries detail=0 and clientX=0, clientY=0.
      if (event.detail === 0 && event.clientX === 0 && event.clientY === 0) {
        onSeekRef.current(0);
        return;
      }
      seekAtClientX(
        event.clientX,
        rectRef.current ?? event.currentTarget.getBoundingClientRect()
      );
    },
    [durationSeconds, onSeekRef, seekAtClientX]
  );

  return {
    dragPos,
    clearHover,
    surfaceProps: {
      onPointerEnter,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onPointerLeave,
      onClick,
    },
  };
}
