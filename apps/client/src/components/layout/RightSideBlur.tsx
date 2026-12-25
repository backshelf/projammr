"use client";

import {
  toggleRailCollapsed,
  useRailCollapsed,
} from "@/components/layout/rail-state";
import { useKeyedTitle } from "@/components/hotkeys/CommandKeys";
import { RailMorph } from "@/components/motion/ArtMorph";
import { PanelRightClose } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import { RailMore } from "@workspace/ui/components/layout/rail-more";
import { useArrival } from "@workspace/ui/components/motion/arrival";
import { m, useReducedMotion } from "@workspace/ui/lib/motion";
import { cn } from "@workspace/ui/lib/utils";
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
  type ReactNode,
} from "react";

const STACK_QUERY = "(width <= 1180px)";
/** Fallback settle timeout slightly past `--dur-settle` (420ms) if `transitionend` does not fire. */
const RAIL_TRANSITION_SETTLE_MS = 450;

const subscribeStacked = (onChange: () => void) => {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const mq = window.matchMedia(STACK_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
};

const getStackedSnapshot = () =>
  typeof window !== "undefined" &&
  Boolean(window.matchMedia?.(STACK_QUERY).matches);

function useIsStacked(): boolean {
  return useSyncExternalStore(
    subscribeStacked,
    getStackedSnapshot,
    () => false
  );
}

/** Desktop collapse trigger mounted inside the right rail's header. */
export function RailCollapseButton({ className }: { className?: string }) {
  const title = useKeyedTitle("Collapse details rail", "toggle-rail");
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      onClick={toggleRailCollapsed}
      aria-label="Collapse details rail"
      title={title}
      className={cn("text-ink-soft hover:text-ink stack:hidden", className)}
    >
      <PanelRightClose className="size-4" aria-hidden />
    </Button>
  );
}

/**
 * The grid track the rail lives in. It spans the whole page height because the
 * canvas grid sizes its rows to content, which is what gives {@link Rail} a
 * column long enough to travel while sticky.
 *
 * Kept separate from {@link Rail}: carrying the glass and the sticky
 * positioning on one element makes the panel stop wherever its content happens
 * to end, which cuts the content off at the top and stops the blur short of
 * the page height. The z-index scopes the rail above the masthead artwork
 * blurring behind its edge.
 */
function RailColumn({
  collapsed,
  desktopHidden,
  children,
}: PropsWithChildren<{ collapsed: boolean; desktopHidden: boolean }>) {
  return (
    <aside
      id={"rightside"}
      aria-label={"Details"}
      aria-hidden={desktopHidden || undefined}
      inert={desktopHidden || undefined}
      data-collapsed={collapsed ? "true" : undefined}
      className={cn(
        "relative z-3 overflow-x-clip [grid-area:rail] stack:overflow-visible",
        collapsed && "pointer-events-none stack:pointer-events-auto"
      )}
    >
      {children}
    </aside>
  );
}

/**
 * The sticky glass panel inside {@link RailColumn}. It clears the app chrome
 * above the canvas (`--menubar`) so the identity block at its head is never
 * clipped, and scrolls internally when it outgrows the viewport.
 */
function Rail({
  children,
  phoneMore,
  more,
  collapsed,
  stacked,
}: RailProps & { collapsed: boolean; stacked: boolean }) {
  const reducedMotion = useReducedMotion() ?? false;
  const [prevCollapsed, setPrevCollapsed] = useState(collapsed);
  const [transitioning, setTransitioning] = useState(false);

  if (prevCollapsed !== collapsed) {
    setPrevCollapsed(collapsed);
    setTransitioning(!stacked && !reducedMotion);
  }

  const isTransitioning = transitioning && !stacked && !reducedMotion;

  useEffect(() => {
    if (!isTransitioning) return;
    const timer = window.setTimeout(() => {
      setTransitioning(false);
    }, RAIL_TRANSITION_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [isTransitioning, collapsed]);

  return (
    <RailMorph>
      <m.div
        {...useArrival("rail")}
        data-transitioning={isTransitioning ? "true" : undefined}
        onTransitionEnd={(event) => {
          if (
            event.target === event.currentTarget &&
            (event.propertyName === "translate" ||
              event.propertyName === "transform" ||
              event.propertyName === "opacity")
          ) {
            setTransitioning(false);
          }
        }}
        onTransitionCancel={(event) => {
          if (event.target === event.currentTarget) {
            setTransitioning(false);
          }
        }}
        className={cn(
          // `rail` is the hook globals.css keys the status pie fill on, which
          // runs only inside it. The blocks space themselves with the hairline
          // rule that divides them, so the column itself adds no gap.
          "rail sticky top-0 flex h-[calc(100dvh-var(--menubar,0px))] w-(--rail) flex-col gap-0 overflow-y-auto [scrollbar-gutter:stable]",
          "border-l border-glass-edge px-4 py-3 pb-10",
          // Suspend backdrop recompositing while the panel slides so the GPU
          // composites a single opaque surface instead of blurring per frame.
          isTransitioning
            ? "bg-paper backdrop-filter-none"
            : "bg-glass backdrop-blur-[20px] backdrop-saturate-[1.2]",
          "motion-move duration-(--dur-settle)",
          collapsed
            ? "translate-x-full opacity-0"
            : "translate-x-0 opacity-100",
          // Below the layout breakpoint it unsticks into a metadata grid under
          // the content, and the glass drops for a flat surface.
          "stack:static stack:h-auto stack:max-h-none stack:w-auto stack:translate-x-0 stack:overflow-visible stack:opacity-100",
          "stack:grid stack:grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] stack:items-start",
          "stack:gap-x-4 stack:gap-y-4 stack:py-4 stack:pr-[max(var(--gutter),env(safe-area-inset-right))] stack:pl-[max(var(--gutter),env(safe-area-inset-left))]",
          "stack:border-t stack:border-b stack:border-l-0 stack:border-rule",
          "stack:bg-paper-sunk stack:backdrop-filter-none"
        )}
      >
        {more == null ? (
          children
        ) : (
          <RailMore more={more} phoneMore={phoneMore}>
            {children}
          </RailMore>
        )}
      </m.div>
    </RailMorph>
  );
}

type RailProps = {
  children: ReactNode;
  /** Blocks that fold with `more` on a phone alone; see `RailMore`. */
  phoneMore?: ReactNode;
  /** Blocks folded behind a "More details" toggle on a phone, where the rail
   *  sits between the title and the content. They follow `children`. */
  more?: ReactNode;
};

/**
 * The page rail: a glass column with sticky content inside it. Callers pass the
 * rail's blocks as children.
 */
export default function RightSideBlur({
  children,
  phoneMore,
  more,
}: RailProps) {
  const collapsed = useRailCollapsed();
  const stacked = useIsStacked();
  const desktopHidden = collapsed && !stacked;

  return (
    <RailColumn collapsed={collapsed} desktopHidden={desktopHidden}>
      <Rail
        more={more}
        phoneMore={phoneMore}
        collapsed={collapsed}
        stacked={stacked}
      >
        {children}
      </Rail>
    </RailColumn>
  );
}
