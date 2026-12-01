"use client";

import type { PlayerSize } from "@/components/music-player/types";
import { imageUrl } from "@/lib/utils";
import { AnimatePresence, FADE, m } from "@workspace/ui/lib/motion";
import { cn } from "@workspace/ui/lib/utils";
import type { CSSProperties, ReactNode } from "react";

/**
 * Full-screen atmospheric cover field for Now Playing: blurred hard behind the
 * lava field and legibility scrim so only its colour field survives.
 */
const FULL_ART_LAYER = cn(
  "absolute inset-0 -z-2 scale-[1.35]",
  "bg-[image:var(--art-image)] bg-cover bg-center blur-[28px] saturate-[1.6]",
  "[--art-opacity:0.85] dark:[--art-opacity:0.7]"
);

/**
 * Compact studio-deck colour wash (`card` / `MiniPlayer`): derived from the
 * extracted `--art` and `--art-glow` pair rather than blurring a busy cover
 * bitmap across small type. Casts a saturated key bloom behind the cover
 * sleeve and a warm diagonal wash across the whole deck while keeping ink
 * crisp without text-shadow halos.
 */
const CARD_WASH_LAYER = cn(
  "pointer-events-none absolute inset-0 -z-1",
  "bg-[radial-gradient(120%_145%_at_10%_18%,color-mix(in_oklab,var(--art)_34%,transparent)_0%,color-mix(in_oklab,var(--art-glow)_22%,transparent)_52%,transparent_92%),linear-gradient(132deg,color-mix(in_oklab,var(--art-glow)_30%,transparent)_0%,color-mix(in_oklab,var(--art)_18%,transparent)_54%,color-mix(in_oklab,var(--art-glow)_12%,transparent)_100%)]",
  "shadow-[inset_0_1px_0_color-mix(in_oklab,var(--art)_24%,transparent)]"
);

/**
 * Both directions are linear and equally long, so at every instant the two
 * layers' opacities sum to the resting one and the field never dips to show
 * the bare surface through.
 */
const ART_IN = { ...FADE.arrive, ease: "linear" } as const;
const ART_OUT = { duration: FADE.arrive.duration, ease: "linear" } as const;

const FULL_SCRIM =
  "pointer-events-none absolute inset-0 -z-1 bg-[linear-gradient(to_bottom,color-mix(in_oklab,var(--paper)_55%,transparent)_0%,color-mix(in_oklab,var(--paper)_70%,transparent)_100%),linear-gradient(to_right,color-mix(in_oklab,var(--art-glow)_18%,transparent),transparent_70%)]";

/**
 * The playing track's artwork light across a player surface.
 *
 * Compact surfaces (`scrim="card"`) wear a rich `--art` / `--art-glow`
 * gradient wash behind their crisp cover sleeve; the full-bleed sheet
 * (`scrim="full"`) layers the blurred cover, optional `LavaField`, and its
 * legibility scrim. Passing `art` freezes each outgoing track's accent pair on
 * its exiting layer so track changes cross-fade smoothly in hue.
 */
export function ArtField({
  cover,
  scrim,
  art,
  field,
}: {
  cover: string | null;
  scrim: PlayerSize;
  /** Inline `--art-*` variables for the track, held per layer across fades. */
  art?: CSSProperties;
  /** Rendered after the cover layers and before the scrim on full-screen views. */
  field?: ReactNode;
}) {
  if (scrim === "card") {
    return (
      <AnimatePresence>
        <m.span
          key={cover ?? "none"}
          className={CARD_WASH_LAYER}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: ART_IN }}
          exit={{ opacity: 0, transition: ART_OUT }}
          style={art}
          aria-hidden
        />
      </AnimatePresence>
    );
  }

  return (
    <>
      <AnimatePresence>
        <m.span
          key={cover ?? "none"}
          className={FULL_ART_LAYER}
          initial={{ opacity: 0 }}
          animate={{ opacity: "var(--art-opacity)", transition: ART_IN }}
          exit={{ opacity: 0, transition: ART_OUT }}
          style={
            {
              ...art,
              "--art-image": cover ? `url("${imageUrl(cover, 256)}")` : "none",
            } as CSSProperties
          }
          aria-hidden
        />
      </AnimatePresence>
      {field}
      <span className={FULL_SCRIM} aria-hidden />
    </>
  );
}
