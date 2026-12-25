"use client";

import { ArtField } from "@/components/music-player/ArtField";
import {
  useCurrentArt,
  useCurrentTrack,
  useLabAltering,
  useLabSpeed,
  useLoadError,
  usePlayerActions,
  useUpcoming,
} from "@/components/music-player/player-hooks";
import { useNowPlaying } from "@/components/music-player/now-playing-context";
import { preloadNowPlaying } from "@/components/music-player/NowPlayingHost";
import { ownerRoute } from "@/components/music-player/owners";
import {
  SecondaryControls,
  Transport,
} from "@/components/music-player/PlayerControls";
import { QueuePopover } from "@/components/music-player/QueuePopover";
import { Scrub } from "@/components/music-player/Scrub";
import { SidebarReveal } from "@/components/sidebar/SidebarReveal";
import {
  artistLabel,
  trackLabel,
  type MusicPlayerTrack,
} from "@/components/music-player/types";
import { AppLink } from "@/components/navigation/AppLink";
import { VersionBadge } from "@/components/track-audio/VersionBadge";
import { hrefFromParsedRoute, imageUrl } from "@/lib/utils";
import { ArrowsDiagonal, Playlist } from "@backshelf/icons";
import { HeightReveal } from "@workspace/ui/components/height-reveal";
import { IconButton } from "@workspace/ui/components/icon-button";
import { Logo } from "@workspace/ui/components/logo";
import { useSidebar } from "@workspace/ui/components/sidebar";
import { useHydrated } from "@workspace/ui/hooks/use-hydrated";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { SURFACE, m } from "@workspace/ui/lib/motion";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { useState, type CSSProperties } from "react";

type MusicPlayerPlacement = "sidebar" | "floating";

const DECK_BASE =
  "grain-surface group/player relative isolate flex flex-col gap-2 overflow-hidden px-3 py-2.5";

const DECK_SIDEBAR = "w-full border-t border-rule bg-paper-sunk";

const DECK_FLOATING = cn(
  "fixed bottom-3 left-3 z-40 hidden w-72 rounded-md border border-glass-edge bg-glass md:flex",
  "shadow-float backdrop-blur-[20px] backdrop-saturate-[1.25]"
);

const LAB_CHIP = cn(
  LABEL,
  "inline-flex h-4 shrink-0 cursor-pointer items-center rounded-xs border px-1 leading-none",
  "border-[color-mix(in_oklab,var(--art)_48%,transparent)] bg-[color-mix(in_oklab,var(--paper)_72%,var(--art)_24%)] text-art",
  "motion-press hover:border-art focus-visible:focus-ring"
);

function PlayerDeck({
  current,
  art,
  detached,
  active = true,
  className,
}: {
  current: MusicPlayerTrack;
  art: CSSProperties;
  detached: boolean;
  /** False while hidden (e.g. collapsed sidebar) so its scrubber pauses rAF updates. */
  active?: boolean;
  className?: string;
}) {
  const { open: nowPlayingOpen, setOpen, setView } = useNowPlaying();
  const labAltering = useLabAltering();
  const speed = useLabSpeed();
  const upcoming = useUpcoming();
  const loadError = useLoadError();
  const { retry } = usePlayerActions();

  const bare = !current.cover;
  const coverUrl = imageUrl(current.cover, 256);
  const route = ownerRoute(current);
  const trackHref =
    current.projectId != null && route
      ? hrefFromParsedRoute(route, current.projectId)
      : null;

  const byline = [current.album, artistLabel(current)]
    .filter(Boolean)
    .join(" · ");
  const failed = loadError !== null && loadError.assetId === current.asset.id;
  const speedChanged = Math.abs(speed - 1) >= 0.005;

  return (
    <div
      data-slot={"music-player"}
      data-bare={bare ? "" : undefined}
      className={cn(DECK_BASE, className)}
      style={art}
    >
      {!bare && (
        <ArtField cover={current.cover ?? null} scrim={"card"} art={art} />
      )}

      {/* Row 1: Crisp square sleeve, track identity, and corner expand/sidebar actions. */}
      <div className={"flex min-w-0 items-center gap-2.5"}>
        <div
          onClick={() => setOpen(true)}
          onPointerEnter={preloadNowPlaying}
          onPointerDown={preloadNowPlaying}
          aria-hidden
          className={
            "group/sleeve relative size-9 shrink-0 cursor-pointer overflow-hidden rounded-xs bg-paper-sunk ring-1 ring-[color-mix(in_oklab,var(--ink)_15%,transparent)] motion-press active:scale-[0.97]"
          }
        >
          {coverUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={coverUrl} alt={""} className={"size-full object-cover"} />
          ) : (
            <span
              className={"grid size-full place-items-center text-ink-faint/60"}
            >
              <Logo className={"size-4"} />
            </span>
          )}
          <span
            className={
              "pointer-events-none absolute inset-0 grid place-items-center bg-ink/55 text-paper opacity-0 motion-reveal fine:group-hover/sleeve:opacity-100"
            }
          >
            <ArrowsDiagonal className={"size-3.5"} />
          </span>
        </div>

        <div className={"min-w-0 flex-1"}>
          <div className={"flex min-w-0 items-center gap-1.5"}>
            <span
              className={
                "min-w-0 truncate text-small leading-snug font-medium text-ink [&_a:hover]:underline"
              }
            >
              {trackHref ? (
                <AppLink href={trackHref}>{trackLabel(current)}</AppLink>
              ) : (
                trackLabel(current)
              )}
            </span>
            {current.trackAudio && (
              <VersionBadge version={current.trackAudio.version} active />
            )}
          </div>
          {byline && (
            <span
              className={cn(
                "block truncate text-micro leading-snug",
                bare
                  ? "text-ink-soft"
                  : "[color:color-mix(in_oklab,var(--ink)_74%,var(--art))]"
              )}
            >
              {byline}
            </span>
          )}
        </div>

        <div
          className={
            "-mt-0.5 -mr-1 flex shrink-0 items-center gap-0.5 self-start"
          }
        >
          {labAltering && (
            <button
              type={"button"}
              onClick={() => {
                setView("lab");
                setOpen(true);
              }}
              aria-label={"Lab active, open Lab"}
              className={LAB_CHIP}
            >
              LAB
            </button>
          )}
          <IconButton
            aria-label={"Now playing"}
            onClick={() => setOpen(true)}
            onPointerEnter={preloadNowPlaying}
            onPointerDown={preloadNowPlaying}
            className={"size-6 [&_svg]:size-3.5"}
          >
            <ArrowsDiagonal />
          </IconButton>
          {detached && <SidebarReveal className={"size-6 [&_svg]:size-3.5"} />}
        </div>
      </div>

      {/* Row 2: Inline studio scrubber with tabular timecodes (or recovery banner on error). */}
      {failed ? (
        <div
          role={"alert"}
          className={
            "flex items-center justify-between gap-2 rounded-xs border border-danger/35 bg-[color-mix(in_oklab,var(--paper)_78%,var(--danger)_14%)] px-2 py-1 font-mono text-micro text-danger"
          }
        >
          <span className={"truncate"}>Can&apos;t play audio</span>
          <button
            type={"button"}
            onClick={retry}
            className={
              "shrink-0 cursor-pointer text-ink underline underline-offset-2 hover:text-art focus-visible:focus-ring"
            }
          >
            Retry
          </button>
        </div>
      ) : (
        <Scrub size={"card"} active={active && !nowPlayingOpen} />
      )}

      {/* Row 3: 3-zone symmetric studio transport — Play stays dead-centre. */}
      <div className={"grid grid-cols-[1fr_auto_1fr] items-center"}>
        <div className={"flex items-center justify-start gap-0.5"}>
          <SecondaryControls.Volume size={"card"} />
          {speedChanged && (
            <button
              type={"button"}
              onClick={() => {
                setView("lab");
                setOpen(true);
              }}
              aria-label={`Playback speed ${speed.toFixed(2)}×, open Lab`}
              className={
                "cursor-pointer rounded-xs px-1 py-0.5 font-mono text-micro/none text-art tabular-nums motion-ink hover:bg-ink/6 focus-visible:focus-ring"
              }
            >
              {speed.toFixed(2)}×
            </button>
          )}
        </div>

        <div className={"flex items-center justify-center gap-0.5"}>
          <Transport size={"card"} />
        </div>

        <div className={"flex items-center justify-end gap-0.5"}>
          <QueuePopover>
            <IconButton aria-label={"Up next"} className={"relative"}>
              <Playlist />
              {upcoming.length > 0 && (
                <span
                  aria-hidden
                  className={
                    "pointer-events-none absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-xs border border-[color-mix(in_oklab,var(--art)_45%,transparent)] bg-[color-mix(in_oklab,var(--paper)_82%,var(--art)_20%)] px-0.5 font-mono text-micro/none text-art tabular-nums"
                  }
                >
                  {upcoming.length}
                </span>
              )}
            </IconButton>
          </QueuePopover>
          <SecondaryControls.Overflow size={"card"} />
        </div>
      </div>
    </div>
  );
}

/**
 * Desktop compact studio player.
 *
 * - `placement="sidebar"`: docks in normal flex flow inside `AppSidebar` right
 *   above the account footer when a track is loaded, and collapses cleanly to
 *   zero height when idle so navigation sections keep the full column.
 * - `placement="floating"` (default): renders as a detached glass studio deck
 *   in the bottom-left corner when the sidebar is collapsed and a track is
 *   loaded.
 */
export const MusicPlayer = ({
  placement = "floating",
}: {
  placement?: MusicPlayerPlacement;
} = {}) => {
  const hydrated = useHydrated();
  const isMobile = useIsMobile();
  const current = useCurrentTrack();
  const art = useCurrentArt();
  const { state } = useSidebar();

  // Hold the last loaded track across HeightReveal's close animation so the
  // sidebar bay folds away with its content intact rather than blanking early.
  const [retained, setRetained] = useState<{
    track: MusicPlayerTrack;
    art: CSSProperties;
  } | null>(() => (current ? { track: current, art } : null));
  if (current && retained?.track !== current) {
    setRetained({ track: current, art });
  }

  if (hydrated && isMobile) return null;

  if (placement === "sidebar") {
    const collapsed = state === "collapsed";
    const shown = current ?? retained?.track ?? null;
    const shownArt = current ? art : (retained?.art ?? art);

    return (
      <div
        className={"hidden shrink-0 md:block"}
        inert={collapsed || undefined}
        aria-hidden={collapsed || undefined}
      >
        <HeightReveal open={current !== null}>
          {shown && (
            <PlayerDeck
              current={shown}
              art={shownArt}
              detached={false}
              active={!collapsed}
              className={DECK_SIDEBAR}
            />
          )}
        </HeightReveal>
      </div>
    );
  }

  if (state !== "collapsed" || !current) return null;

  return (
    <m.div
      variants={SURFACE}
      initial={"hidden"}
      animate={"shown"}
      className={"contents"}
    >
      <PlayerDeck
        current={current}
        art={art}
        detached
        className={DECK_FLOATING}
      />
    </m.div>
  );
};
