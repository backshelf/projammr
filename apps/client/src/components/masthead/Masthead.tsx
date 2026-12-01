"use client";

import {
  toggleRailCollapsed,
  useRailCollapsed,
} from "@/components/layout/rail-state";
import { MastheadMorph } from "@/components/motion/ArtMorph";
import { PanelRightOpen } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import { EdgeBarcode } from "@workspace/ui/components/edge-barcode";
import { useArrival } from "@workspace/ui/components/motion/arrival";
import { m } from "@workspace/ui/lib/motion";
import { COLUMN, EYEBROW } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import type { PropsWithChildren, ReactNode } from "react";
import { toast } from "sonner";

/** The heading's class string, shared with the inline title editor so an
 *  editable title is set exactly like a fixed one. */
export const mastheadTitle = (compact: boolean) =>
  cn(
    "mb-2 font-heading tracking-[-0.015em] text-balance wrap-break-word",
    compact
      ? "max-w-[24ch] text-title"
      : "max-w-[18ch] text-display phone:text-title",
    "leading-[1.02]"
  );

/**
 * The one loud element of every entity page: an oversized blurred-artwork
 * field behind a breadcrumb, an eyebrow, the title and a byline, with a slot
 * for the player row.
 *
 * The blurred-artwork field and its legibility scrim are rendered one level up
 * by `ArtProvider`, as siblings of the scroll container's content rather than
 * children of this header: a blurred, scaled layer trapped in the masthead's
 * own stacking context would bleed over the page body below it. They read
 * `--art-image` and the accent channel from that same wrapper; when no artwork
 * resolves anywhere in the hierarchy `--art-image` is `none` and only the
 * grayscale scrim shows. The art's mask fades it to zero well above the field's
 * bottom so it dissolves into the page rather than cutting on a line.
 *
 * {@link MastheadMorph} puts the header in its own view-transition group so it
 * stays above the art while the art morphs, and slides it on a running-order
 * step.
 *
 * A `title` given as an element rather than a string carries its own arrival —
 * `InlineTitleEditor` is the one that does — because the editor owns the root
 * the heading swaps under.
 */
export function Masthead({
  crumbs,
  eyebrow,
  title,
  byline,
  barcode,
  collapsedStatus,
  cover,
  hasRail = false,
  compact = false,
  className,
  children,
}: PropsWithChildren<{
  className?: string;
  crumbs?: ReactNode;
  eyebrow?: ReactNode;
  title: ReactNode;
  byline?: ReactNode;
  /** Frameless top-right edge-cut barcode (real UPC/EAN/ISRC or deterministic entity ID). */
  barcode?: { value: string; kind?: string };
  /** Status chip shown in the masthead byline while the desktop right rail is collapsed. */
  collapsedStatus?: ReactNode;
  /** Square cover art sleeve displayed prominently beside the title on the left. */
  cover?: ReactNode;
  /** Whether this page has a collapsible desktop right rail (renders the reopen trigger while collapsed). */
  hasRail?: boolean;
  /** Render the title at the compact size — used where titles run long. */
  compact?: boolean;
}>) {
  const eyebrowArrival = useArrival("eyebrow");
  const titleArrival = useArrival("title");
  const bylineArrival = useArrival("byline");
  const railCollapsed = useRailCollapsed();

  const handleBarcodeCopied = (copiedValue: string) => {
    toast.success(
      barcode?.kind
        ? `Copied ${barcode.kind}: ${copiedValue}`
        : `Copied ${copiedValue}`
    );
  };

  return (
    <MastheadMorph>
      <header
        className={cn(
          // `masthead` scopes the status pie fill in globals.css to this
          // header. The upper hero zone holds `--masthead-head` on its own so
          // the listening sky above the cover + title stays calm and never
          // collapses or jumps when a track's audio/analysis slot expands below.
          "masthead on-art relative flex flex-col pt-(--gutter) pr-[max(var(--gutter),env(safe-area-inset-right))] pb-6 pl-[max(var(--gutter),env(safe-area-inset-left))]",
          "phone:pt-4",
          className
        )}
      >
        {barcode && (
          <>
            <EdgeBarcode
              value={barcode.value}
              kind={barcode.kind}
              onCopied={handleBarcodeCopied}
              className="phone:hidden"
            />
            <EdgeBarcode
              value={barcode.value}
              kind={barcode.kind}
              compact
              showDigits={false}
              onCopied={handleBarcodeCopied}
              className="hidden phone:flex"
            />
          </>
        )}

        <div className="flex min-h-(--masthead-head) flex-col">
          {crumbs && (
            <div className={cn(COLUMN, barcode && "pr-60 phone:pr-36")}>
              {crumbs}
            </div>
          )}

          <div className={cn("mt-auto pt-14 phone:pt-8", COLUMN)}>
            <div className="flex items-end gap-5 phone:gap-3.5">
              {cover && <div className="shrink-0 pb-0.5">{cover}</div>}
              <div className="min-w-0 flex-1">
                {eyebrow && (
                  <m.div
                    {...eyebrowArrival}
                    className={cn(
                      EYEBROW,
                      "flex flex-wrap items-center gap-1.5 text-ink/85 [text-shadow:0_1px_6px_color-mix(in_oklab,var(--paper)_80%,transparent)]"
                    )}
                  >
                    <span aria-hidden="true" className="text-art">
                      +
                    </span>
                    <span>{eyebrow}</span>
                    {barcode && (
                      <span
                        aria-hidden="true"
                        className="font-mono text-ink/75"
                      >
                        {"// "}
                        {barcode.value}
                      </span>
                    )}
                  </m.div>
                )}
                {typeof title === "string" ? (
                  <m.h1 {...titleArrival} className={mastheadTitle(compact)}>
                    {title}
                  </m.h1>
                ) : (
                  title
                )}
                {(byline ||
                  (railCollapsed && (collapsedStatus || hasRail))) && (
                  <m.div
                    {...bylineArrival}
                    className={
                      "on-art-soft flex flex-wrap items-center gap-3 text-body"
                    }
                  >
                    {railCollapsed && collapsedStatus && (
                      <span className="stack:hidden">{collapsedStatus}</span>
                    )}
                    {byline}
                    {railCollapsed && hasRail && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={toggleRailCollapsed}
                        aria-label="Open details rail"
                        title="Open details rail (⌘])"
                        className="ml-auto h-7 gap-1.5 border-rule-strong bg-glass px-2 font-sub text-micro tracking-[0.08em] text-ink uppercase backdrop-blur-sm stack:hidden"
                      >
                        <PanelRightOpen className="size-3.5" aria-hidden />
                        <span>Details</span>
                      </Button>
                    )}
                  </m.div>
                )}
              </div>
            </div>
          </div>
        </div>

        {children && <div className={COLUMN}>{children}</div>}
      </header>
    </MastheadMorph>
  );
}
