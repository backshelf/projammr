"use client";

import { AudioLoadErrorNotice } from "@/components/music-player/AudioLoadErrorNotice";
import { PlayGlyph } from "@/components/music-player/PlayGlyph";
import {
  useIsPlaying,
  useLoadError,
  usePlayerActions,
} from "@/components/music-player/player-hooks";
import { Scrub } from "@/components/music-player/Scrub";
import { DurationReadout } from "@/components/share/ShareMasthead";
import { useShareRoom } from "@/components/share/ShareRoom";
import { VersionBadge } from "@workspace/ui/components/version-badge";
import { SkipBackFilled, SkipForwardFilled } from "@backshelf/icons";
import { IconButton } from "@workspace/ui/components/icon-button";
import { useCanvasRoot } from "@workspace/ui/components/layout/scroll-root";
import { AnimatePresence, FADE, m } from "@workspace/ui/lib/motion";
import { COLUMN } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { useEffect, useState } from "react";

/**
 * Sticky mini-transport pinned at the top of the share scroll container once
 * the masthead's play band scrolls out of view (e.g. while reading or writing
 * comments). Occupies zero layout height when hidden so it never shifts the
 * masthead or track list.
 */
export function ShareStickyTransport({
  hasTopBar = false,
}: {
  hasTopBar?: boolean;
}) {
  const { entries, index, entry, loaded, artwork, select, start } =
    useShareRoom();
  const { togglePlay, prev, next, retry } = usePlayerActions();
  const isPlaying = useIsPlaying();
  const loadError = useLoadError();
  const rootRef = useCanvasRoot();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!entry) return;
    const root = rootRef?.current ?? null;
    const target = (root ?? document).querySelector(
      '[data-slot="share-transport"]'
    );
    if (!target || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      ([item]) => {
        if (!item) return;
        const rootTop = item.rootBounds?.top ?? 0;
        setVisible(
          !item.isIntersecting && item.boundingClientRect.bottom <= rootTop + 1
        );
      },
      { root, threshold: 0 }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [entry, rootRef]);

  if (!entry) return null;

  const onArt = artwork !== null;
  const failed = loadError !== null && loadError.assetId === entry.assetId;

  return (
    <div className={"sticky top-0 z-30 h-0 overflow-visible"}>
      <AnimatePresence>
        {visible && (
          <m.div
            role={"region"}
            aria-label={"Playback controls"}
            variants={FADE}
            initial={"hidden"}
            animate={"shown"}
            exit={"leaving"}
            className={cn(
              "border-b border-glass-edge bg-glass backdrop-blur-[20px] backdrop-saturate-[1.2] phone:backdrop-blur-md",
              !hasTopBar && "pt-[env(safe-area-inset-top)]",
              onArt && "on-art"
            )}
          >
            <div
              className={cn(
                COLUMN,
                "flex items-center gap-x-2.5 gap-y-1 px-(--gutter) py-2 phone:flex-wrap"
              )}
            >
              <div
                className={"flex shrink-0 items-center gap-0.5 coarse:gap-4"}
              >
                {entries.length > 1 && (
                  <IconButton
                    aria-label={"Previous"}
                    onClick={() =>
                      loaded
                        ? prev()
                        : select((index - 1 + entries.length) % entries.length)
                    }
                  >
                    <SkipBackFilled />
                  </IconButton>
                )}
                <IconButton
                  variant={"play"}
                  aria-label={
                    loaded && isPlaying
                      ? `Pause ${entry.title}`
                      : `Play ${entry.title}`
                  }
                  onClick={loaded ? togglePlay : () => start()}
                >
                  <PlayGlyph playing={loaded && isPlaying} />
                </IconButton>
                {entries.length > 1 && (
                  <IconButton
                    aria-label={"Next"}
                    onClick={() =>
                      loaded ? next() : select((index + 1) % entries.length)
                    }
                  >
                    <SkipForwardFilled />
                  </IconButton>
                )}
              </div>

              <div className={"flex min-w-0 flex-1 items-center gap-2"}>
                <span className={"truncate text-small font-medium text-ink"}>
                  {entry.title}
                </span>
                {entry.version != null && (
                  <VersionBadge version={entry.version} active={loaded} />
                )}
              </div>

              {failed ? (
                <div
                  className={
                    "shrink-0 phone:order-last phone:w-full phone:basis-full"
                  }
                >
                  <AudioLoadErrorNotice variant={"compact"} onRetry={retry} />
                </div>
              ) : (
                loaded && (
                  <div
                    className={
                      "w-28 shrink-0 phone:order-last phone:w-full phone:basis-full"
                    }
                  >
                    <Scrub size={"card"} showTimes={false} className={"mt-0"} />
                  </div>
                )
              )}

              <DurationReadout
                loaded={loaded}
                durationMs={entry.durationMs}
                onArt={onArt}
              />
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
