import { useHeardSide } from "@/components/music-player/player-hooks";
import {
  artistLabel,
  trackLabel,
  type MusicPlayerTrack,
} from "@/components/music-player/types";
import { VersionBadge } from "@workspace/ui/components/version-badge";
import { imageUrl } from "@/lib/utils";
import { Volume } from "@backshelf/icons";

/**
 * The loaded track at the head of a queue listing, framed as the active studio
 * deck slot so upcoming items below read clearly against what is playing now.
 */
export function CurrentTrackRow({ track }: { track: MusicPlayerTrack }) {
  const byline = [track.album, artistLabel(track)].filter(Boolean).join(" · ");
  const cover = imageUrl(track.cover, 64);
  const side = useHeardSide();

  return (
    <div
      className={
        "flex shrink-0 items-center gap-2.5 border-b border-rule bg-[color-mix(in_oklab,var(--art)_8%,transparent)] px-3 py-2"
      }
    >
      {cover ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={cover}
          alt={""}
          className={
            "size-7 shrink-0 rounded-xs object-cover ring-1 ring-[color-mix(in_oklab,var(--ink)_14%,transparent)]"
          }
        />
      ) : (
        <span
          className={
            "grid size-7 shrink-0 place-items-center rounded-xs bg-paper-sunk text-art ring-1 ring-rule"
          }
          aria-hidden
        >
          <Volume size={14} />
        </span>
      )}
      <div className={"min-w-0 flex-1"}>
        <p
          className={
            "flex min-w-0 items-center gap-1.5 text-small font-medium text-ink"
          }
        >
          <span className={"min-w-0 truncate"}>{trackLabel(track)}</span>
          {track.trackAudio?.version != null && (
            <VersionBadge
              version={track.trackAudio.version}
              side={side}
              active
            />
          )}
        </p>
        {byline && (
          <p className={"truncate text-micro text-ink-soft"}>{byline}</p>
        )}
      </div>
      <span className={"shrink-0 text-art"} aria-hidden>
        <Volume size={14} />
      </span>
    </div>
  );
}
