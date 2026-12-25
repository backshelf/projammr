import { AppLink } from "@/components/navigation/AppLink";
import {
  newerCommitsHref,
  newerCommitsLabel,
} from "@/components/track-audio/version-rows";
import type { TrackAudioWithAsset } from "@workspace/api/api";

/**
 * Says the set has moved on since the version was bounced, linking to what
 * changed; nothing while the version is still the set as it stands.
 */
export function NewerCommitsLink({
  audio,
  trackId,
}: {
  audio: TrackAudioWithAsset;
  trackId: number;
}) {
  const label = newerCommitsLabel(audio.bouncedFrom);
  const href = newerCommitsHref(audio.bouncedFrom, {
    projectId: audio.asset.projectId,
    trackId,
  });
  if (label == null || href == null) return null;
  return (
    <AppLink
      href={href}
      className="text-ink underline decoration-rule-strong underline-offset-2 motion-ink hover:decoration-current"
    >
      {label}
    </AppLink>
  );
}
