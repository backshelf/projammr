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

/** How much of the section has to be in the canvas before it arrives, and how
 *  far short of the bottom edge that counts: it arrives as the reader reaches
 *  it, not the moment its first pixel clears the fold. */
const REACHED = { amount: 0.15, margin: "0px 0px -10% 0px" } as const;

/** Stable resting style so re-renders never overwrite imperatively managed
 *  arrival styles while a below-the-fold section is waiting or animating. */
const REST_STYLE = { opacity: 1, transform: "none" } as const;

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

    let stopOpacity: { stop: () => void } | undefined;
    let stopY: { stop: () => void } | undefined;

    // The observer stops watching a section it has reported, so the arrival
    // runs once: a section the reader scrolls back past stays as it is.
    const stopInView = inView(
      section,
      () => {
        delete section.dataset.arrival;
        stopOpacity = animate(0, 1, {
          ...FADE.move,
          onUpdate: (value) => {
            section.style.opacity = String(value);
          },
          onComplete: () => {
            section.style.opacity = "1";
          },
        });
        if (rise) {
          stopY = animate(rise, 0, {
            ...SPRING.surface,
            onUpdate: (value) => {
              section.style.transform =
                value === 0 ? "none" : `translateY(${value}px)`;
            },
            onComplete: () => {
              section.style.transform = "none";
            },
          });
        }
      },
      { root: canvas, ...REACHED }
    );

    return () => {
      stopInView();
      stopOpacity?.stop();
      stopY?.stop();
    };
  }, [root, rise]);

  return (
    <section ref={ref} className={className} style={REST_STYLE}>
      {children}
    </section>
  );
}
