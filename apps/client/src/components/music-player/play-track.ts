import {
  fromAudioOwner,
  MusicPlayerTrack,
} from "@/components/music-player/types";
import {
  clientGetCollectionPrimaryAudios,
  clientGetPlayableTracks,
  clientGetTrackAttachments,
  clientGetTrackAudios,
  type TrackListQuery,
} from "@/lib/client-api";
import type { PlaybackPolicy, VersionToPlay } from "@/lib/policies/playback";
import type {
  PlayableAudio,
  PlayableTrackAudio,
  TrackAudioWithAsset,
} from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { isAudioFileName } from "@workspace/api/lib/upload";
import { toast } from "sonner";

/** What playing a track reads from the playback policy. */
export type TrackPlayPolicy = Pick<
  PlaybackPolicy,
  "versionToPlay" | "noAudioFallback"
>;

const latest = (audios: PlayableTrackAudio[]) =>
  audios.reduce((best, audio) => (audio.version > best.version ? audio : best));

const VERSION_PICKS: Record<
  VersionToPlay,
  (audios: PlayableTrackAudio[]) => PlayableTrackAudio
> = {
  primary: (audios) =>
    audios.find((audio) => audio.isPrimary) ?? latest(audios),
  latest,
};

/** The version `choice` plays out of a track's non-empty list of versions. */
export const chooseVersion = (
  audios: PlayableTrackAudio[],
  choice: VersionToPlay
): PlayableTrackAudio => VERSION_PICKS[choice](audios);

/** The player's track for one version of track `trackId`. */
export function audioToPlayable(
  trackId: number,
  audio: PlayableTrackAudio,
  title?: string
): MusicPlayerTrack {
  return {
    asset: audio.asset,
    ownerType: "track",
    ownerId: trackId,
    title,
    ...fromAudioOwner(audio.owner),
    trackAudio: {
      id: audio.id,
      version: audio.version,
      isPrimary: audio.isPrimary,
      lufs: audio.lufs,
    },
  };
}

/** Builds a playable `MusicPlayerTrack` from a track page's metadata and audio version. */
export function trackAudioToPlayable(
  track: {
    trackId: number;
    title: string;
    artists?: string[];
    projectId?: number;
    cover?: string | null;
  },
  audio: TrackAudioWithAsset
): MusicPlayerTrack {
  return {
    title: track.title,
    artists: track.artists,
    projectId: track.projectId,
    cover: track.cover ?? undefined,
    asset: audio.asset,
    ownerId: track.trackId,
    ownerType: "track",
    trackAudio: {
      id: audio.id,
      version: audio.version,
      isPrimary: audio.isPrimary,
      lufs: audio.lufs,
    },
  };
}

/**
 * What playing track `trackId` plays: the version `policy` picks, else (with
 * no track audio at all) the newest audio attachment where the policy falls
 * back to one. Null, having said why, when there is nothing to play.
 */
export async function trackToPlayable(
  trackId: number,
  policy: TrackPlayPolicy,
  title?: string
): Promise<MusicPlayerTrack[] | null> {
  const audios = await clientGetTrackAudios(trackId);
  if (isActionError(audios)) {
    toast.error("Could not load this track’s versions");
    return null;
  }

  if (audios.length > 0) {
    return [
      audioToPlayable(
        trackId,
        chooseVersion(audios, policy.versionToPlay),
        title
      ),
    ];
  }

  const noAudio = () => {
    toast.error(`${title ?? "This track"} has no audio`);
    return null;
  };
  if (policy.noAudioFallback === "none") return noAudio();

  const attachments = await clientGetTrackAttachments(trackId);
  if (isActionError(attachments)) {
    toast.error("Could not load this track’s versions");
    return null;
  }

  const audioAttachments = attachments.filter((a) => isAudioFileName(a.name));
  if (audioAttachments.length === 0) return noAudio();

  const newest = [...audioAttachments].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  )[0]!;
  toast("No version yet. Playing the newest audio attachment");

  return [{ asset: newest, ownerType: "track", ownerId: trackId, title }];
}

/** What playing collection `collectionId` plays: each track's `versionToPlay` version. */
export async function collectionToPlayable(
  collectionId: number,
  versionToPlay: VersionToPlay
): Promise<MusicPlayerTrack[] | null> {
  const audios = await clientGetCollectionPrimaryAudios(
    collectionId,
    versionToPlay
  );
  if (isActionError(audios)) {
    toast.error("Could not load collection audio");
    return null;
  }

  if (audios.length === 0) {
    toast.error("This collection has no playable tracks");
    return null;
  }

  return audios.map(playableFromAudio);
}

/** The most tracks one read names. */
const IDS_PER_READ = 500;

/**
 * What playing a project's track listing plays: each track's `versionToPlay`
 * version, in the order `query` lists them, and where in that `from` is. With
 * `ids`, those tracks alone, in that order, `start` being -1 when `from` has no
 * version. Tracks with no version are left out, so the result can be empty.
 * Null, having said why, when it cannot be read.
 */
export async function tracksToPlayable(
  projectId: number,
  versionToPlay: VersionToPlay,
  {
    query,
    ids,
    from,
  }: {
    query?: TrackListQuery;
    ids?: readonly number[];
    from?: number;
  }
): Promise<{ items: MusicPlayerTrack[]; start: number } | null> {
  const reads = ids
    ? Array.from({ length: Math.ceil(ids.length / IDS_PER_READ) }, (_, page) =>
        clientGetPlayableTracks(projectId, {
          version: versionToPlay,
          ids: ids
            .slice(page * IDS_PER_READ, (page + 1) * IDS_PER_READ)
            .join(","),
        })
      )
    : [
        clientGetPlayableTracks(projectId, {
          ...query,
          version: versionToPlay,
          from,
        }),
      ];
  const items: MusicPlayerTrack[] = [];
  let start = 0;
  for (const result of await Promise.all(reads)) {
    if (isActionError(result)) {
      toast.error("Could not load the tracks to play");
      return null;
    }
    start = result.start;
    items.push(...result.audios.map(playableFromAudio));
  }
  if (ids && from !== undefined) {
    start = items.findIndex((item) => item.ownerId === from);
  }
  return { items, start };
}

/** The player's track for one audio of a queue the server put together. */
export const playableFromAudio = ({
  trackId,
  trackAudio,
  owner,
  ...asset
}: PlayableAudio): MusicPlayerTrack => ({
  asset: { id: asset.id, name: asset.name, assetPath: asset.assetPath },
  ownerType: "track",
  ownerId: trackId,
  trackAudio,
  ...fromAudioOwner(owner),
});
