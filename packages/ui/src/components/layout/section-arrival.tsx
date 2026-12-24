"use client";

import { useCanvasRoot } from "@workspace/ui/components/layout/scroll-root";
import {
  animate,
  FADE,
  inView,
  SPRING,
  useMotionValue,
  useReducedMotion,
} from "@workspace/ui/lib/motion";
import { useEffect, useRef, type ReactNode } from "react";

/** How far a section that is waiting sits below where it comes to rest. */
const RISE = 12;

/** Resting inline style for sections that start above the fold. */
const REST_STYLE = { opacity: 1, transform: "none" } as const;

/** How much of the section has to be in the canvas before it arrives, and how
 *  far short of the bottom edge that counts: it arrives as the reader reaches
 *  it, not the moment its first pixel clears the fold. */
const REACHED = { amount: 0.15, margin: "0px 0px -10% 0px" } as const;

const formatTranslateY = (value: number) =>
  value === 0 ? "none" : `translateY(${value}px)`;

/**
 * A section that arrives as the reader reaches it. A section inside the
 * page's scroll container when it mounts is left at rest — the page's own
 * entrance covers that moment — and only one below the fold goes quiet and
 * waits for the eye, carrying `data-arrival` while it does.
 *
 * The measurement runs once, as the section mounts. A section it finds below
 * the fold is off-screen, so it can go quiet with nobody watching it happen;
 * one the reader can already see is never touched at all.
 */
export function SectionArrival({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const root = useCanvasRoot();
  const opacity = useMotionValue(1);
  const y = useMotionValue(0);
  /** Reduced motion arrives on light alone: the section holds its place. */
  const rise = useReducedMotion() ? 0 : RISE;

  useEffect(() => {
    const section = ref.current;
    const canvas = root?.current;
    if (!section || !canvas) return;
    if (
      section.getBoundingClientRect().top <=
      canvas.getBoundingClientRect().bottom
    ) {
      return;
    }

    opacity.set(0);
    y.set(rise);
    section.style.opacity = "0";
    section.style.transform = formatTranslateY(rise);
    section.dataset.arrival = "waiting";

    // Drive inline styles directly from the motion values rather than through
    // `m.section`, whose async `LazyMotion` mount replays the initial `{1, 0}`
    // snapshot and overwrites styles set here before features finish loading.
    const offOpacity = opacity.on("change", (value) => {
      section.style.opacity = String(value);
    });
    const offY = y.on("change", (value) => {
      section.style.transform = formatTranslateY(value);
    });
    const animations: { stop(): void }[] = [];

    // The observer stops watching a section it has reported, so the arrival
    // runs once: a section the reader scrolls back past stays as it is.
    const stopInView = inView(
      section,
      () => {
        delete section.dataset.arrival;
        animations.push(
          animate(opacity, 1, FADE.move),
          animate(y, 0, SPRING.surface)
        );
      },
      { root: canvas, ...REACHED }
    );

    return () => {
      stopInView();
      offOpacity();
      offY();
      for (const animation of animations) {
        animation.stop();
      }
    };
  }, [root, opacity, y, rise]);

  return (
    <section ref={ref} className={className} style={REST_STYLE}>
      {children}
    </section>
  );
}
