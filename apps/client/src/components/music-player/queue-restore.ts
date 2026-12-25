/**
 * A kept queue fetched afresh: each entry is read again from the server, so a
 * restored queue plays what exists now and carries the metadata the server
 * has now. A version or a file that is gone, or that the listener can no
 * longer reach, resolves to null for the caller to drop. A read that fails
 * says nothing either way, so it fails the whole restore and the kept queue
 * is left as it was.
 */

import {
  audioToPlayable,
  playableFromAudio,
} from "@/components/music-player/play-track";
import type { StoredQueueEntry } from "@/components/music-player/player-storage";
import type {
  MusicPlayerTrack,
  PlayableAsset,
} from "@/components/music-player/types";
import {
  clientGetAsset,
  clientGetPlayableVersions,
  clientGetTrackAudios,
} from "@/lib/client-api";
import type { PlayableAudio, PlayableTrackAudio } from "@workspace/api/api";
import {
  type ActionError,
  isActionError,
} from "@workspace/api/lib/action-result";

/** The reads a restore makes; tests pass fakes. Each rejects when it fails. */
export type QueueReads = {
  /** Those of a project's versions that are still there. */
  versions: (
    projectId: number,
    trackAudioIds: number[]
  ) => Promise<PlayableAudio[]>;
  /** A track's versions, or null once the track is gone. */
  trackAudios: (trackId: number) => Promise<PlayableTrackAudio[] | null>;
  /** A file and the project it sits in, or null once it is gone. */
  asset: (
    assetId: number
  ) => Promise<(PlayableAsset & { projectId: number }) | null>;
};

/** The most versions one read names. */
const VERSIONS_PER_READ = 500;

/** `result`, or null for a row the listener cannot reach; throws on any other error. */
function reached<T>(result: T | ActionError): T | null {
  if (!isActionError(result)) return result;
  if (result.status === 403 || result.status === 404) return null;
  throw new Error(result.error);
}

const browserQueueReads: QueueReads = {
  versions: async (projectId, ids) =>
    reached(await clientGetPlayableVersions(projectId, ids)) ?? [],
  trackAudios: async (trackId) => reached(await clientGetTrackAudios(trackId)),
  asset: async (assetId) => reached(await clientGetAsset(assetId)),
};

type VersionEntry = Extract<StoredQueueEntry, { kind: "version" }>;

/** The versions a project's entries name, by id, read together. */
async function versionsByProject(
  entries: readonly StoredQueueEntry[],
  reads: QueueReads
): Promise<Map<number, PlayableAudio>> {
  const wanted = new Map<number, Set<number>>();
  for (const entry of entries) {
    if (entry.kind !== "version" || entry.projectId === undefined) continue;
    const ids = wanted.get(entry.projectId) ?? new Set();
    wanted.set(entry.projectId, ids.add(entry.trackAudioId));
  }
  const pages = [...wanted].flatMap(([projectId, set]) => {
    const ids = [...set];
    return Array.from(
      { length: Math.ceil(ids.length / VERSIONS_PER_READ) },
      (_, page) =>
        reads.versions(
          projectId,
          ids.slice(page * VERSIONS_PER_READ, (page + 1) * VERSIONS_PER_READ)
        )
    );
  });
  const found = (await Promise.all(pages)).flat();
  return new Map(found.map((audio) => [audio.trackAudio.id, audio]));
}

/**
 * Each of `entries` as the player's track, or null where it no longer
 * resolves, in the order given. The versions of one project are read
 * together. One that is not there any more, or whose project was not kept,
 * is looked for on its track, which may have moved to another project.
 */
export async function resolveStoredQueue(
  entries: readonly StoredQueueEntry[],
  reads: QueueReads = browserQueueReads
): Promise<(MusicPlayerTrack | null)[]> {
  const versions = await versionsByProject(entries, reads);
  const byTrack = new Map<number, Promise<PlayableTrackAudio[] | null>>();
  const versionsOf = (trackId: number) => {
    let read = byTrack.get(trackId);
    if (!read) {
      read = reads.trackAudios(trackId);
      byTrack.set(trackId, read);
    }
    return read;
  };

  async function version(
    entry: VersionEntry
  ): Promise<MusicPlayerTrack | null> {
    const known = versions.get(entry.trackAudioId);
    if (known) return playableFromAudio(known);
    const audios = await versionsOf(entry.trackId);
    const audio = audios?.find(({ id }) => id === entry.trackAudioId);
    return audio ? audioToPlayable(entry.trackId, audio) : null;
  }

  async function resolve(
    entry: StoredQueueEntry
  ): Promise<MusicPlayerTrack | null> {
    if (entry.kind === "version") return version(entry);
    const asset = await reads.asset(entry.assetId);
    if (!asset) return null;
    return {
      asset: { id: asset.id, name: asset.name, assetPath: asset.assetPath },
      ownerType: entry.ownerType,
      ownerId: entry.ownerId,
      projectId: asset.projectId,
    };
  }

  return Promise.all(entries.map(resolve));
}
