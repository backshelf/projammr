"use client";

import { RecordSleeve, SearchIconSlot } from "@/components/art/RecordSleeve";
import { ArchivedFlag } from "@/components/track/ArchivedFlag";
import { scoreMultiField } from "@/lib/search-scoring";
import { noteTitle } from "@/lib/utils";
import { Notebook } from "@backshelf/icons";
import type { NoteSummary, TrackSummary } from "@workspace/api/api";

import { PickerDetail } from "./EntityPicker";

/** Scores a track against a picker query across title, artists, collection, key, and BPM. */
export const trackMatches = (track: TrackSummary, q: string) =>
  scoreMultiField(
    [
      { text: track.title, weight: 1.0, strong: true },
      { text: (track.artists ?? []).join(", "), weight: 0.85, strong: true },
      { text: track.collectionTitle, weight: 0.6 },
      { text: track.key, weight: 0.5 },
      { text: track.bpm ? `${track.bpm} bpm` : null, weight: 0.5 },
    ],
    q
  ).score;

/** One track as a picker row: cover sleeve, title, archived flag, and studio meta. */
export function TrackRow({ track }: { track: TrackSummary }) {
  const meta = [
    track.artists?.length ? track.artists.join(", ") : null,
    track.collectionTitle,
    track.bpm ? `${track.bpm} BPM` : null,
    track.key,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <RecordSleeve artwork={track.artwork} kind="track" />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium text-ink">{track.title}</span>
          {track.archivedAt && <ArchivedFlag />}
        </span>
        {meta && <PickerDetail>{meta}</PickerDetail>}
      </span>
    </>
  );
}

/** One note as a picker row: icon slot, title, and opening preview text. */
export function NoteRow({ note }: { note: NoteSummary }) {
  return (
    <>
      <SearchIconSlot>
        <Notebook />
      </SearchIconSlot>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-ink">
          {noteTitle(note.title)}
        </span>
        {note.preview && (
          <span className="block truncate text-small text-ink-soft">
            {note.preview}
          </span>
        )}
      </span>
    </>
  );
}
