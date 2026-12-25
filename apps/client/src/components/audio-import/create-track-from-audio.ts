import { linkTrackAudios } from "@/actions/track-audios";
import { createTrack } from "@/actions/tracks";
import { uploadAsset } from "@/components/uploads/upload-client";
import { linkTracks } from "@/entities/collection/api";
import { browserApi } from "@/lib/browser-api";
import { defineMutation } from "@/lib/mutation";
import { storageLimitFailure, storageLimitMessage } from "@/lib/storage-limit";
import type { ActionError } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";

/**
 * How far one track's import has got. Hand the same one back to try again: the
 * files already up and the track already made are used, not made twice.
 */
export type AudioImportProgress = {
  assetIds: number[];
  createdTrackId: number | null;
  inCollection: boolean;
};

export const noProgress = (): AudioImportProgress => ({
  assetIds: [],
  createdTrackId: null,
  inCollection: false,
});

/**
 * Uploads audio files as a track's versions, in the order given, making the
 * track first unless `trackId` names one. The files go up before the track is
 * made, so a failed upload never leaves an empty track behind. Writes what it
 * finished into `progress` as it goes.
 */
export const createTrackFromAudio = (
  {
    projectId,
    files,
    title,
    trackId,
    collectionId,
  }: {
    projectId: number;
    files: readonly File[];
    /** The new track's title. */
    title: string;
    /** An existing track to add the files to, in place of making one. */
    trackId?: number;
    /** A collection the new track goes in. */
    collectionId?: number;
  },
  progress: AudioImportProgress = noProgress(),
  onProgress?: (fraction: number) => void
) =>
  defineMutation(async (): Promise<{ trackId: number } | ActionError> => {
    for (let i = progress.assetIds.length; i < files.length; i += 1) {
      const uploaded = await uploadAsset(files[i]!, projectId, (fraction) =>
        onProgress?.((i + fraction) / files.length)
      );
      if (isActionError(uploaded)) {
        const limit = storageLimitFailure(uploaded);
        return limit ? { error: storageLimitMessage(limit) } : uploaded;
      }
      progress.assetIds.push(uploaded.id);
    }

    let target = trackId ?? progress.createdTrackId;
    if (target === null) {
      const created = await createTrack({ projectId, title });
      if (isActionError(created)) return created;
      target = progress.createdTrackId = created.id;
    }

    if (trackId === undefined && collectionId && !progress.inCollection) {
      const joined = await linkTracks(browserApi, collectionId, [target]);
      if (isActionError(joined)) return joined;
      progress.inCollection = true;
    }

    const linked = await linkTrackAudios(target, progress.assetIds);
    if (isActionError(linked)) return linked;
    return { trackId: target };
  }, ["route", "collection-tracks"]);
