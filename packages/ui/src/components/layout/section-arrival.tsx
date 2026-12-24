"use client";

import { useCanvasRoot } from "@workspace/ui/components/layout/scroll-root";
import {
  animate,
  FADE,
  inView,
  SPRING,
  useReducedMotion,
} from "@workspace/ui/lib/motion";
import { useEffect, useRef, type ReactNode } from "react";

/** How far a section that is waiting sits below where it comes to rest. */
const RISE = 12;

/** Stable initial resting style so React re-renders do not overwrite waiting styles. */
const INITIAL_STYLE = { opacity: 1, transform: "none" } as const;

/** How much of the section has to be in the canvas before it arrives, and how
 *  far short of the bottom edge that counts: it arrives as the reader reaches
 *  it, not the moment its first pixel clears the fold. */
const REACHED = { amount: 0.15, margin: "0px 0px -10% 0px" } as const;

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

    section.style.opacity = "0";
    section.style.transform = rise ? `translateY(${rise}px)` : "none";
    section.dataset.arrival = "waiting";

    let controls: ReturnType<typeof animate>[] = [];
    // The observer stops watching a section it has reported, so the arrival
    // runs once: a section the reader scrolls back past stays as it is.
    const stopObserving = inView(
      section,
      () => {
        delete section.dataset.arrival;
        controls = [animate(section, { opacity: [0, 1] }, FADE.move)];
        if (rise) {
          controls.push(animate(section, { y: [rise, 0] }, SPRING.surface));
        }
      },
      { root: canvas, ...REACHED }
    );

    return () => {
      stopObserving();
      for (const control of controls) control.stop();
    };
  }, [root, rise]);

  return (
    <section ref={ref} className={className} style={INITIAL_STYLE}>
      {children}
    </section>
  );
}
