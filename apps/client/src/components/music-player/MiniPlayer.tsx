"use client";

import { ArtField } from "@/components/music-player/ArtField";
import { AudioLoadErrorNotice } from "@/components/music-player/AudioLoadErrorNotice";
import { CoverMorph } from "@/components/music-player/CoverMorph";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { flickCommits } from "@/components/music-player/flick";
import { useOpenLab } from "@/components/music-player/LabStrip";
import { useNowPlaying } from "@/components/music-player/now-playing-context";
import { preloadNowPlaying } from "@/components/music-player/NowPlayingHost";
import {
  useCurrentArt,
  useCurrentTrack,
  useHeardSide,
  useHeardTrack,
  useIsPlaying,
  useLabAltering,
  useLabSummary,
  useLoadError,
  usePlayerActions,
} from "@/components/music-player/player-hooks";
import { Scrub } from "@/components/music-player/Scrub";
import { artistLabel, trackLabel } from "@/components/music-player/types";
import { VersionBadge } from "@workspace/ui/components/version-badge";
import { imageUrl } from "@/lib/utils";
import { PlayGlyph } from "@/components/music-player/PlayGlyph";
import { SkipForwardFilled } from "@backshelf/icons";
import { IconButton } from "@workspace/ui/components/icon-button";
import { TrackCell } from "@workspace/ui/components/table";
import { m, useDragControls } from "@workspace/ui/lib/motion";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import {
  useRef,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

/** How far the strip lifts before it is at its stop: the whole reach of the
 *  pull, and the distance a slow one has to cover to open the view. */
const PULL_REACH = 48;

/** Past this much travel the pointer was a pull rather than a tap, so the
 *  click it leaves behind belongs to the pull. */
const PULL_SLOP = 8;

/**
 * The phone's docked studio transport, above the tab bar: crisp cover sleeve,
 * record-lit `--art` gradient wash, hairline playhead along the top seam, and
 * thumb-sized transport marks.
 */
export function MiniPlayer() {
  const current = useCurrentTrack();
  const heard = useHeardTrack();
  const side = useHeardSide();
  const art = useCurrentArt();
  const isPlaying = useIsPlaying();
  const loadError = useLoadError();
  const { togglePlay, next, retry } = usePlayerActions();
  const { coverInSheet, openFromCover } = useNowPlaying();
  const openLab = useOpenLab();
  const isPhone = useIsMobile();
  const labAltering = useLabAltering();
  const labSummary = useLabSummary();

  const pull = useDragControls();
  const pulledRef = useRef(false);

  const startPull = (event: ReactPointerEvent) => {
    preloadNowPlaying();
    pulledRef.current = false;
    if (event.pointerType !== "touch") return;
    pull.start(event, { distanceThreshold: PULL_SLOP });
  };

  const swallowPullClick = (event: ReactMouseEvent) => {
    if (!pulledRef.current) return;
    pulledRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  if (!current) return null;

  const bare = !current.cover;
  const failed = loadError !== null && loadError.assetId === current.asset.id;
  const byline = [current.album, artistLabel(current)]
    .filter(Boolean)
    .join(" · ");

  return (
    <m.div
      drag={"y"}
      dragControls={pull}
      dragListener={false}
      dragConstraints={{ top: -PULL_REACH, bottom: 0 }}
      dragElastic={0.15}
      dragSnapToOrigin
      dragTransition={{ bounceStiffness: 600, bounceDamping: 40 }}
      onDragStart={() => {
        pulledRef.current = true;
      }}
      onDragEnd={(_, info) => {
        if (flickCommits(-info.offset.y, -info.velocity.y / 1000, PULL_REACH))
          openFromCover();
      }}
      className={
        "grain-surface relative isolate flex h-(--miniplayer-height) items-center gap-2 overflow-hidden border-t border-rule bg-paper-sunk px-(--gutter)"
      }
      style={art}
    >
      {!bare && (
        <ArtField cover={current.cover ?? null} scrim={"card"} art={art} />
      )}
      <div className={"absolute inset-x-0 top-0"}>
        <Scrub size={"hairline"} />
      </div>

      <button
        type={"button"}
        onClick={failed ? retry : openFromCover}
        onPointerDownCapture={startPull}
        onClickCapture={swallowPullClick}
        className={"min-w-0 flex-1 touch-none text-left"}
      >
        <TrackCell
          image={imageUrl(current.cover, 64)}
          size={"xl"}
          wrapThumb={(thumb) => (
            <CoverMorph active={isPhone && !coverInSheet}>{thumb}</CoverMorph>
          )}
        >
          <span className={"min-w-0 flex-1"}>
            <span
              className={
                "flex min-w-0 items-center gap-1.5 text-small font-medium text-ink"
              }
            >
              <span className={"min-w-0 truncate"}>{trackLabel(current)}</span>
              {heard?.trackAudio && (
                <VersionBadge
                  version={heard.trackAudio.version}
                  side={side}
                  active
                />
              )}
            </span>
            <span
              className={cn(
                "block truncate text-micro",
                bare
                  ? "text-ink-soft"
                  : "[color:color-mix(in_oklab,var(--ink)_74%,var(--art))]"
              )}
            >
              {labAltering ? labSummary : byline}
            </span>
          </span>
        </TrackCell>
        <span className={"sr-only"}>
          {failed ? " — Retry playback" : " — Now playing"}
        </span>
      </button>

      {labAltering && (
        <button
          type={"button"}
          onClick={openLab}
          aria-label={"Lab active, open Lab"}
          className={cn(
            LABEL,
            "relative inline-flex h-4 shrink-0 items-center rounded-xs border px-1 leading-none",
            "art-chip hover:art-chip-hover",
            "motion-press hover:border-art focus-visible:focus-ring",
            "coarse:after:absolute coarse:after:-inset-x-2 coarse:after:-inset-y-3.5 coarse:after:content-['']"
          )}
        >
          LAB
        </button>
      )}

      {failed ? (
        <AudioLoadErrorNotice
          variant={"compact"}
          onRetry={retry}
          className={"shrink-0"}
        />
      ) : (
        <IconButton
          size={"touch"}
          variant={"play"}
          aria-label={isPlaying ? "Pause" : "Play"}
          onClick={togglePlay}
        >
          <PlayGlyph playing={isPlaying} />
        </IconButton>
      )}
      <IconButton size={"touch"} aria-label={"Next"} onClick={next}>
        <SkipForwardFilled />
      </IconButton>
    </m.div>
  );
}
