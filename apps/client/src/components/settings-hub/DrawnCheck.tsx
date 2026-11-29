"use client";

import { FADE, m, useReducedMotion } from "@workspace/ui/lib/motion";
import { cn } from "@workspace/ui/lib/utils";

/**
 * Sharp check drawn as a path so its stroke runs as it arrives: the mark of
 * something the server has just confirmed. Matches `@backshelf/icons`'s 20x20
 * geometric Check. Whole at once under reduced motion. Decorative; the words
 * beside it say what happened.
 */
export function DrawnCheck({ className }: { className?: string }) {
  const reduced = useReducedMotion();

  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden
      className={cn("size-3", className)}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="square"
      strokeLinejoin="miter"
      strokeMiterlimit={2}
    >
      <m.path
        d="M3.75 10.5L8 14.75L16.5 5.5"
        initial={{ pathLength: reduced ? 1 : 0 }}
        animate={{ pathLength: 1, transition: FADE.move }}
      />
    </svg>
  );
}
