import {
  type MusicPlayerTrack,
  trackLabel,
  versionLabel,
} from "@/components/music-player/types";
import { IMAGE_WIDTHS, imageUrl } from "@/lib/utils";

const MEDIA_ARTWORK_WIDTHS = IMAGE_WIDTHS.filter((width) => width >= 256);

const MEDIA_ARTWORK_FALLBACK: MediaImage[] = [
  { src: "/icon/default", sizes: "512x512", type: "image/png" },
];

export const DEFAULT_SEEK_OFFSET_SECONDS = 10;

const clamp = (v: number, min: number, max: number) =>
  Math.max(min, Math.min(max, v));

export function mediaSession(): MediaSession | null {
  return typeof navigator !== "undefined" && "mediaSession" in navigator
    ? navigator.mediaSession
    : null;
}

export function setMediaActionHandler(
  session: MediaSession,
  action: MediaSessionAction,
  handler: MediaSessionActionHandler | null
) {
  try {
    session.setActionHandler(action, handler);
  } catch {
    // Ignore action names unsupported by the current browser's MediaSession.
  }
}

export function syncMediaPositionState({
  duration,
  position,
  playbackRate,
}: {
  duration: number;
  position: number;
  playbackRate: number;
}) {
  const session = mediaSession();
  if (!session || !("setPositionState" in session)) return;
  if (!duration || !Number.isFinite(duration)) {
    session.setPositionState();
    return;
  }
  const safePosition = Number.isFinite(position) ? position : 0;
  session.setPositionState({
    duration,
    playbackRate,
    position: clamp(safePosition, 0, duration),
  });
}

export function setMediaPlaybackState(state: MediaSessionPlaybackState) {
  const session = mediaSession();
  if (session) session.playbackState = state;
}

export function updateMediaMetadata(track: MusicPlayerTrack | null) {
  const session = mediaSession();
  if (!session) return;
  if (!track) {
    session.metadata = null;
    return;
  }
  const version = versionLabel(track);
  const baseTitle = trackLabel(track);
  session.metadata = new MediaMetadata({
    title: version ? `${baseTitle} · ${version}` : baseTitle,
    artist: track.artists?.join(", ") || "",
    album: track.album || "",
    artwork: track.cover
      ? MEDIA_ARTWORK_WIDTHS.map((width) => ({
          src: imageUrl(track.cover, width),
          sizes: `${width}x${width}`,
          type: "image/webp",
        }))
      : MEDIA_ARTWORK_FALLBACK,
  });
}
