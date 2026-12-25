"use client";

import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import React from "react";

/**
 * Keeps the tail of the rail folded away whenever the rail stacks above the
 * page body (`stack:`, ≤ 1180px). Below that breakpoint the rail sits between
 * the title and the content, so only the highest-signal leading blocks earn
 * viewport height above the fold and the tail opens on demand. Above `stack:`
 * the rail is the sticky side column again, where there is room for
 * everything: the button hides and the group dissolves into the column with
 * `contents`. The toggle sits after the group rather than before it, so the
 * group is the last shown block's next sibling and the seam rule in
 * `RailBlock` can find its first block.
 *
 * The fold uses Tailwind's `stack:hidden` utility rather than the HTML
 * `hidden` attribute — preflight styles `[hidden]` with `display: none
 * !important`, which no utility can override, so `contents` would lose at
 * every width.
 */
export const RailMore = ({
  children,
  phoneMore,
  more,
}: {
  /** The leading blocks, always shown. */
  children: React.ReactNode;
  /** Blocks that stay out while the rail is stacked and fold with the tail on a
   *  phone, for a page whose content should start on the first screen. */
  phoneMore?: React.ReactNode;
  /** The tail that folds away while the rail is stacked. */
  more: React.ReactNode;
}) => {
  const [open, setOpen] = React.useState(false);
  const tail = (
    <div
      className={cn(
        "contents",
        open
          ? "stack:col-span-full stack:grid stack:grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] stack:items-start stack:gap-x-4 stack:gap-y-4"
          : "stack:hidden"
      )}
    >
      {more}
    </div>
  );

  return (
    <>
      {children}
      {phoneMore == null ? (
        tail
      ) : (
        // The tail is nested so it still follows a block, which is what the
        // seam rule in `RailBlock` finds its first one by.
        <div className={cn("contents", !open && "phone:hidden")}>
          {phoneMore}
          {tail}
        </div>
      )}
      <button
        type={"button"}
        onClick={() => setOpen((wasOpen) => !wasOpen)}
        aria-expanded={open}
        className={cn(
          LABEL,
          "col-span-full hidden justify-self-start py-2 text-ink-soft stack:inline-flex stack:items-center coarse:min-h-11",
          // Beside the one block a closed phone rail has left.
          phoneMore != null &&
            !open &&
            "phone:col-span-1 phone:self-end phone:justify-self-end"
        )}
      >
        {open ? "Fewer details" : "More details"}
      </button>
    </>
  );
};
