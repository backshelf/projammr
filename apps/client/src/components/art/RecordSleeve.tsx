"use client";

import { imageUrl } from "@/lib/utils";
import { Disc, FileMusic, Music } from "@backshelf/icons";
import type { Artwork } from "@workspace/api/api";
import { cn } from "@workspace/ui/lib/utils";
import type { ComponentType, CSSProperties, ReactNode } from "react";

export type RecordSleeveKind = "collection" | "track" | "project";

const FALLBACK_ICON: Record<
  RecordSleeveKind,
  ComponentType<{ className?: string }>
> = {
  collection: Disc,
  track: Music,
  project: FileMusic,
};

/**
 * Crisp 28px square cover sleeve matching `TrackCell` geometry (`64px` 2x
 * proxy resize), falling back to a recessed neutral plate with a quiet
 * `@backshelf/icons` glyph when unillustrated.
 *
 * Replaces the legacy 10px `ArtSwatch` squares in search results and pickers.
 */
export function RecordSleeve({
  artwork,
  kind,
  className,
}: {
  artwork: Artwork | null | undefined;
  kind: RecordSleeveKind;
  className?: string;
}) {
  const assetPath = artwork?.assetPath;

  if (assetPath) {
    return (
      <span
        aria-hidden
        data-slot="record-sleeve"
        className={cn(
          "relative inline-block size-7 shrink-0 overflow-hidden rounded-[3px] bg-paper-sunk bg-[image:var(--thumb,none)] bg-cover bg-center",
          "after:pointer-events-none after:absolute after:inset-0 after:rounded-[3px] after:ring-1 after:ring-[color-mix(in_oklab,var(--ink)_12%,transparent)] after:ring-inset",
          className
        )}
        style={
          {
            "--thumb": `url(${imageUrl(assetPath, 64)})`,
          } as CSSProperties
        }
      />
    );
  }

  const FallbackIcon = FALLBACK_ICON[kind];
  return (
    <span
      aria-hidden
      data-slot="record-sleeve"
      data-empty=""
      className={cn(
        "inline-flex size-7 shrink-0 items-center justify-center rounded-[3px] border border-rule bg-paper-sunk text-ink-faint",
        className
      )}
    >
      <FallbackIcon className="size-3.5" />
    </span>
  );
}

/**
 * Matching 28px monochrome icon slot for non-artwork rows (Studio, Comments,
 * Notebook, Actions, Settings) so every title in a list aligns on one rail.
 */
export function SearchIconSlot({
  children,
  warn = false,
  className,
}: {
  children: ReactNode;
  warn?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      data-slot="search-icon-slot"
      className={cn(
        "inline-flex size-7 shrink-0 items-center justify-center rounded-[3px] bg-paper-sunk/80 text-ink-soft",
        "[&_svg]:size-3.5 [&_svg]:text-current",
        warn && "text-warn",
        className
      )}
    >
      {children}
    </span>
  );
}
