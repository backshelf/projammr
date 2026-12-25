"use client";

import { bounceView } from "@/components/lab/bounce-view";
import { useCloseNowPlaying } from "@/components/music-player/now-playing-context";
import { ownerRoute } from "@/components/music-player/owners";
import {
  useBounce,
  useLabBypass,
  usePlayerActions,
} from "@/components/music-player/player-hooks";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import { AppLink } from "@/components/navigation/AppLink";
import { useTrackAudioMeasure } from "@/components/track-audio/measures";
import { BOUNCE_EXTENSIONS } from "@/lib/policies/lab";
import { useLabPolicy } from "@/lib/policies/provider";
import { hrefFromParsedRoute } from "@/lib/utils";
import { Loader, Upload as UploadIcon } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { playedBars, WaveBars } from "@workspace/ui/components/waveform";
import { cn } from "@workspace/ui/lib/utils";
import { toBars } from "@workspace/ui/lib/waveform-bars";
import { useMemo } from "react";

/** Enough bars to read as the song's shape at the sheet's narrowest. */
const PRINT_BARS = 96;
const NO_PEAKS: number[] = [];

/**
 * Prints what the Lab plays to a local 24-bit FLAC download: the
 * `OfflineAudioContext` render and encode run behind the store's `bounce`
 * action, reporting each phase through `useBounce`. Once downloaded, an
 * opt-in `Add to track` menu puts that rendered file on the track, as its next
 * version or as an attachment, via `uploadBounce`.
 *
 * The version's own waveform is the print. It waits in faint ink, and the
 * render draws it in the artwork colour from left to right as far as it has
 * really got; the encode, download and optional upload hold the finished print
 * while the caption updates, and an uploaded bounce links what it became by
 * name. A failed render clears the print and says why; a failed upload keeps
 * the print and the menu so the listener can retry. Without stored peaks
 * the caption alone carries the progress.
 */
export function Bounce({ current }: { current: MusicPlayerTrack }) {
  const status = useBounce();
  const bypass = useLabBypass();
  const { bounce, uploadBounce, setLabBypass } = usePlayerActions();
  const closeNowPlaying = useCloseNowPlaying();
  const view = bounceView(status, bypass);
  const { bounceFormat } = useLabPolicy();
  const format = BOUNCE_EXTENSIONS[bounceFormat].toUpperCase();

  const peaks =
    useTrackAudioMeasure<number[]>(current.trackAudio?.id ?? null, "peaks") ??
    NO_PEAKS;
  const bars = useMemo(() => toBars(peaks, PRINT_BARS), [peaks]);

  const href =
    view.uploadedName != null && current.projectId != null
      ? hrefFromParsedRoute(ownerRoute(current), current.projectId)
      : null;

  return (
    <div className="flex flex-col gap-2">
      {bars.length > 0 && (
        <div
          aria-hidden
          className="wave pointer-events-none flex h-8 items-center justify-between overflow-hidden"
          style={{
            ["--played" as string]: playedBars(view.printed, bars.length),
          }}
        >
          <WaveBars bars={bars} />
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p
          role="status"
          className={cn(
            "min-w-0 flex-1 text-small tabular-nums",
            view.warning ? "basis-full sm:basis-auto" : "truncate",
            view.failed
              ? "text-danger"
              : view.warning
                ? "text-warn"
                : "text-ink-soft"
          )}
        >
          {view.caption}
          {view.downloadedName && (
            <>
              {" · "}
              <span className="text-ink">{view.downloadedName}</span>
            </>
          )}
          {view.uploadedName && (
            <>
              {" · "}
              {href ? (
                <AppLink
                  href={href}
                  onClick={closeNowPlaying}
                  className="text-ink underline decoration-ink-faint underline-offset-2 hover:decoration-ink"
                >
                  {view.uploadedName}
                </AppLink>
              ) : (
                <span className="text-ink">{view.uploadedName}</span>
              )}
            </>
          )}
        </p>
        <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1">
          {bypass && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setLabBypass(false)}
            >
              Turn on the Lab
            </Button>
          )}
          {view.canUpload && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={view.running !== null}
                >
                  {view.running === "upload" ? (
                    <Loader className="animate-spin" />
                  ) : (
                    <UploadIcon />
                  )}
                  Add to track
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => uploadBounce("version")}>
                  As new version
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => uploadBounce("attachment")}>
                  As attachment
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={bounce}
            disabled={bypass || view.running !== null}
          >
            Download with Lab effects ({format})
          </Button>
        </div>
      </div>
    </div>
  );
}
