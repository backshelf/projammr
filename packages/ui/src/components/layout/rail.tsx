import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import React from "react";

/**
 * The identity block at the rail's head: the page's artwork sharp and small
 * beside the entity's name and a one-line subtitle. Keeps the subject present
 * once the masthead has scrolled out of view. The thumb reads `--art-image`
 * from the surrounding ArtProvider, so no src is passed here.
 */
export const RailIdentity = ({
  title,
  subtitle,
  cover,
  action,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  /** Optional interactive cover slot (e.g. inline uploader) replacing the static `--art-image` thumb. */
  cover?: React.ReactNode;
  /** Optional trailing action button (e.g. desktop rail collapse toggle). */
  action?: React.ReactNode;
}) => (
  <div
    className={"flex min-h-10 items-center gap-2.5 pt-0.5 pb-2.5 stack:hidden"}
  >
    {cover ?? (
      <div
        className={
          "size-8 shrink-0 rounded-sm bg-paper-sunk bg-[image:var(--art-image)] bg-cover bg-center ring-1 ring-rule"
        }
        aria-hidden={"true"}
      />
    )}

    <span className={"min-w-0 flex-1"}>
      <span
        className={
          "block truncate font-sub text-micro/[1.3] tracking-[0.08em] uppercase"
        }
      >
        {title}
      </span>
      {subtitle != null && (
        <span className={"block truncate text-micro text-ink-soft"}>
          {subtitle}
        </span>
      )}
    </span>

    {action && <div className="shrink-0">{action}</div>}
  </div>
);

/**
 * One rail field. Consecutive blocks are divided by a single hairline rather
 * than a stack of Separators, so the rule reads as a seam between groups
 * instead of a slice through equal parts. `rail-seam:` (globals.css) picks
 * out every block that follows another, including across the wrapper
 * RailMore folds the tail into. In the unstuck metadata grid below the layout
 * breakpoint the blocks are cells rather than a stack, so the seam is
 * dropped — it would otherwise draw across the grid.
 */
export const RailBlock = ({
  className,
  grid = false,
  rows = false,
  ...props
}: React.ComponentProps<"div"> & {
  /** Two-up grid for short scalar fields (key/BPM), so they pair off instead
   *  of each taking a full row. */
  grid?: boolean;
  /** A vertical pair of full-width fields — for values too long to share a
   *  column at rail width (created/updated timestamps) but that still read
   *  as one paired block rather than two separate `RailBlock`s. */
  rows?: boolean;
}) => (
  <div
    data-slot="rail-block"
    className={cn(
      // Below the layout breakpoint every block is its own auto-fit column
      // in the unstuck rail grid (`Rail` in RightSideBlur.tsx). A paired
      // block still needs both halves, so it claims the full row there
      // instead of being squeezed into one auto-fit column and splitting
      // that in two again.
      grid && "grid grid-cols-2 gap-x-3 gap-y-2 stack:col-span-full",
      rows && "flex flex-col gap-2",
      "rail-seam:mt-3 rail-seam:border-t rail-seam:border-rule rail-seam:pt-3",
      "stack:rail-seam:mt-0 stack:rail-seam:border-t-0 stack:rail-seam:pt-0",
      className
    )}
    {...props}
  />
);

/** The tracked-caps label above a rail value, with an optional action slot. */
export const RailLabel = ({
  children,
  action,
}: {
  children: React.ReactNode;
  action?: React.ReactNode;
}) => (
  <div
    className={cn(
      LABEL,
      "mb-1 flex items-center justify-between gap-2 text-ink-soft"
    )}
  >
    <span>{children}</span>
    {action}
  </div>
);
