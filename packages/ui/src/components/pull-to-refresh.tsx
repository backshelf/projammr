"use client";

import { Loader } from "@backshelf/icons";
import { useHaptics } from "@workspace/ui/components/haptics";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import { useReducedMotion } from "@workspace/ui/lib/motion";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

/** Vertical drag required (after damping) before releasing triggers a refresh. */
export const PULL_THRESHOLD_PX = 64;
const MAX_PULL_PX = 96;
const DEADZONE_PX = 8;
const DAMPING = 0.45;
const MIN_REFRESH_MS = 320;

const INTERACTIVE_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [role="slider"], [data-slot="sheet-content"], [data-slot="dialog-content"], [data-base-ui-swipe-ignore], [role="dialog"], .touch-none';

function findScrollContainer(
  start: EventTarget | null,
  boundary: HTMLElement
): HTMLElement | null {
  let node = start instanceof Element ? start : null;
  while (node && node !== boundary) {
    if (node instanceof HTMLElement) {
      if (node.hasAttribute("data-scroll-root")) return node;
      const overflowY = window.getComputedStyle(node).overflowY;
      if (
        (overflowY === "auto" || overflowY === "scroll") &&
        node.scrollHeight > node.clientHeight
      ) {
        return node;
      }
    }
    node = node.parentElement;
  }
  return boundary.querySelector<HTMLElement>("[data-scroll-root]");
}

/**
 * Touch-only pull-to-refresh wrapper for standalone PWA pages where
 * `overscroll-behavior: none` suppresses browser rubber-banding. Only engages
 * when the active scroll container is at `scrollTop === 0` and the gesture is
 * predominantly downward, leaving vertical scrolling, horizontal swipes, and
 * portaled sheets untouched.
 */
export function PullToRefresh({
  onRefresh,
  targetRef,
  className,
  children,
}: {
  onRefresh: () => void | Promise<void>;
  /** Optional explicit scroll element to inspect instead of auto-detecting. */
  targetRef?: RefObject<HTMLElement | null>;
  className?: string;
  children: ReactNode;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const onRefreshRef = useLatestRef(onRefresh);
  const haptic = useHaptics();
  const hapticRef = useLatestRef(haptic);
  const reducedMotion = useReducedMotion() ?? false;

  const [pullPx, setPullPx] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const refreshingRef = useLatestRef(refreshing);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;

    let tracking = false;
    let locked = false;
    let crossed = false;
    let startX = 0;
    let startY = 0;
    let currentPull = 0;
    let scroller: HTMLElement | null = null;
    let mounted = true;
    let settleTimer: number | null = null;

    const reset = () => {
      tracking = false;
      locked = false;
      crossed = false;
      currentPull = 0;
      scroller = null;
      setPullPx(0);
    };

    const onTouchStart = (event: TouchEvent) => {
      if (refreshingRef.current || event.touches.length !== 1) return;
      const target = event.target;
      if (target instanceof Element && target.closest(INTERACTIVE_SELECTOR)) {
        return;
      }

      const container = targetRef?.current ?? findScrollContainer(target, el);
      if (container && container.scrollTop > 0) return;

      const touch = event.touches[0]!;
      tracking = true;
      locked = false;
      crossed = false;
      startX = touch.clientX;
      startY = touch.clientY;
      currentPull = 0;
      scroller = container;
    };

    const onTouchMove = (event: TouchEvent) => {
      if (!tracking || event.touches.length !== 1) {
        if (tracking) reset();
        return;
      }
      if (scroller && scroller.scrollTop > 0) {
        reset();
        return;
      }

      const touch = event.touches[0]!;
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (!locked) {
        if (Math.abs(dx) < DEADZONE_PX && Math.abs(dy) < DEADZONE_PX) return;
        if (dy <= 0 || Math.abs(dx) > dy) {
          reset();
          return;
        }
        locked = true;
      }

      if (dy <= 0) {
        currentPull = 0;
        setPullPx(0);
        return;
      }

      event.preventDefault();
      const nextPull = Math.min(MAX_PULL_PX, Math.round(dy * DAMPING));
      currentPull = nextPull;
      setPullPx(nextPull);

      if (!crossed && nextPull >= PULL_THRESHOLD_PX) {
        crossed = true;
        hapticRef.current();
      } else if (crossed && nextPull < PULL_THRESHOLD_PX) {
        crossed = false;
      }
    };

    const onTouchEnd = () => {
      if (!tracking) return;
      const shouldRefresh = locked && currentPull >= PULL_THRESHOLD_PX;
      tracking = false;
      locked = false;
      crossed = false;
      scroller = null;

      if (!shouldRefresh) {
        currentPull = 0;
        setPullPx(0);
        return;
      }

      setRefreshing(true);
      setPullPx(PULL_THRESHOLD_PX);

      const finish = () => {
        if (!mounted) return;
        setRefreshing(false);
        setPullPx(0);
        currentPull = 0;
      };

      let pending: Promise<void> | void;
      try {
        pending = onRefreshRef.current();
      } catch (error: unknown) {
        pending = Promise.reject(error);
      }

      Promise.resolve(pending)
        .catch((error: unknown) => {
          console.error("PullToRefresh onRefresh failed:", error);
        })
        .finally(() => {
          if (!mounted) return;
          if (settleTimer !== null) window.clearTimeout(settleTimer);
          settleTimer = window.setTimeout(finish, MIN_REFRESH_MS);
        });
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", reset, { passive: true });

    return () => {
      mounted = false;
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", reset);
    };
  }, [targetRef, hapticRef, onRefreshRef, refreshingRef]);

  const progress = Math.min(1, pullPx / PULL_THRESHOLD_PX);
  const ready = pullPx >= PULL_THRESHOLD_PX;
  const visible = refreshing || pullPx > 0;

  return (
    <div
      ref={wrapperRef}
      data-slot="pull-to-refresh"
      className={cn("relative min-h-0 flex-1 overflow-hidden", className)}
    >
      {visible && (
        <div
          role="status"
          aria-live="polite"
          data-slot="pull-to-refresh-indicator"
          data-state={refreshing ? "refreshing" : ready ? "ready" : "pulling"}
          className={cn(
            "pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-center gap-2 border-b border-rule bg-paper/90 px-(--gutter) py-2 backdrop-blur-sm",
            !reducedMotion && "motion-ink"
          )}
          style={{
            opacity: refreshing ? 1 : Math.max(0.25, progress),
            transform: reducedMotion
              ? undefined
              : `translateY(${Math.min(0, pullPx - 40)}px)`,
          }}
        >
          <Loader
            className={cn(
              "size-3.5 shrink-0 text-ink-soft",
              ready && "text-art",
              refreshing && !reducedMotion && "animate-spin text-art"
            )}
            style={
              !refreshing && !reducedMotion
                ? { transform: `rotate(${Math.round(progress * 180)}deg)` }
                : undefined
            }
          />
          <span
            className={cn(
              LABEL,
              ready || refreshing ? "text-ink" : "text-ink-soft"
            )}
          >
            {refreshing
              ? "Refreshing"
              : ready
                ? "Release to refresh"
                : "Pull to refresh"}
          </span>
          <span
            aria-hidden
            className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-art"
            style={{
              transform: `scaleX(${refreshing ? 1 : progress})`,
            }}
          />
        </div>
      )}
      {children}
    </div>
  );
}
