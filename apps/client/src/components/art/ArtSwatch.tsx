import type { CSSProperties } from "react";
import type { Artwork } from "@workspace/api/api";
import { artVarsFromArtwork } from "@/lib/art";
import { cn } from "@workspace/ui/lib/utils";

/**
 * A 2px vertical artwork accent spine for sidebar rows.
 *
 * The colour is the item's own extracted accent rather than the surrounding
 * page's: each mark carries its accent as a local `--art-light` / `--art-dark`
 * pair (never `--art` inline — that would pin it to one theme), which the
 * rules in `globals.css` resolve to `--art` for whichever theme is active.
 * Renders as a quiet neutral hairline when the item carries no distinct hue of
 * its own. Search results and pickers use `RecordSleeve` instead.
 */
export function ArtSwatch({
  artwork,
  className,
}: {
  artwork: Artwork | null;
  variant?: "spine";
  className?: string;
}) {
  const hasHue = artwork?.accentHue != null;
  if (!hasHue) {
    return (
      <span
        aria-hidden
        data-slot="art-swatch"
        data-variant="spine"
        data-fallback=""
        className={cn(
          "inline-block h-3.5 w-0.5 shrink-0 rounded-full bg-rule-strong motion-ink",
          "group-hover/menu-button:bg-ink-faint group-data-[active=true]/menu-button:bg-ink-soft",
          className
        )}
      />
    );
  }

  const { "--art-light": artLight, "--art-dark": artDark } =
    artVarsFromArtwork(artwork);

  return (
    <span
      aria-hidden
      data-slot="art-swatch"
      data-variant="spine"
      className={cn(
        "inline-block h-3.5 w-0.5 shrink-0 rounded-full bg-art",
        className
      )}
      style={
        {
          "--art-light": artLight,
          "--art-dark": artDark,
        } as CSSProperties
      }
    />
  );
}
