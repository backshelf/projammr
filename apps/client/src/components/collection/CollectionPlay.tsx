"use client";

import { ImportAudioButton } from "@/components/audio-import/AudioImport";
import { PlayAffordance } from "@/components/music-player/PlayAffordance";
import { Upload } from "@backshelf/icons";

/**
 * The masthead's transport: Play, or Upload audio (to an editor) while the
 * collection has nothing to play.
 */
export function CollectionPlay({
  collectionId,
  title,
  playableTracks,
}: {
  collectionId: number;
  title: string;
  /** How many tracks Play would queue; null when that could not be read. */
  playableTracks: number | null;
}) {
  if (playableTracks === 0) {
    return (
      <ImportAudioButton variant="outline" className="mt-6">
        <Upload data-icon="inline-start" />
        Upload audio
      </ImportAudioButton>
    );
  }

  return (
    <div className="mt-6">
      <PlayAffordance kind="collection" id={collectionId} title={title} hero />
    </div>
  );
}
