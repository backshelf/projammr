"use client";

import { ImportAudioButton } from "@/components/audio-import/AudioImport";
import { PlayAffordance } from "@/components/music-player/PlayAffordance";
import { Upload } from "@backshelf/icons";

/**
 * The masthead's transport: Play, or Upload audio while the collection has
 * nothing to play. Someone who cannot upload keeps a disabled Play that says so.
 */
export function CollectionPlay({
  collectionId,
  title,
  hasAudio,
  canEdit,
}: {
  collectionId: number;
  title: string;
  /** Whether Play would queue anything. */
  hasAudio: boolean;
  canEdit: boolean;
}) {
  if (!hasAudio && canEdit) {
    return (
      <ImportAudioButton variant="outline" className="mt-6">
        <Upload data-icon="inline-start" />
        Upload audio
      </ImportAudioButton>
    );
  }

  return (
    <div className="mt-6">
      <PlayAffordance
        kind="collection"
        id={collectionId}
        title={title}
        noAudio={!hasAudio}
        hero
      />
    </div>
  );
}
