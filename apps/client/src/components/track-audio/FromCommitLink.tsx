import { AppLink } from "@/components/navigation/AppLink";
import {
  fromCommitHref,
  fromSetLabel,
} from "@/components/track-audio/version-rows";
import { GitCommit } from "@backshelf/icons";
import type { TrackAudioWithAsset } from "@workspace/api/api";

/**
 * Compact "from Coast Road.als, 'added strings'" link opening the track's
 * Studio history drawer on the commit the version was bounced from; nothing for
 * a version no set recorded, and plain text when no commit covers the bounce.
 */
export function FromCommitLink({
  audio,
  trackId,
}: {
  audio: TrackAudioWithAsset;
  trackId: number;
}) {
  const label = fromSetLabel(audio.bouncedFrom);
  if (label == null) return null;

  const href = fromCommitHref(audio.bouncedFrom, {
    projectId: audio.asset.projectId,
    trackId,
  });

  const content = (
    <>
      <GitCommit className="size-3.5 shrink-0 text-ink-faint" aria-hidden />
      <span className="truncate">{label}</span>
    </>
  );

  if (href == null) {
    return (
      <span
        className="inline-flex min-w-0 items-center gap-1 truncate"
        title={label}
      >
        {content}
      </span>
    );
  }

  return (
    <AppLink
      href={href}
      title={label}
      className="inline-flex min-w-0 items-center gap-1 truncate motion-ink hover:text-ink"
    >
      {content}
    </AppLink>
  );
}
