"use client";

import type { UploadRows } from "@/components/uploads/use-upload-queue";
import type { TrackAudioWithAsset } from "@workspace/api/api";
import { type ComponentProps, createContext, use } from "react";

/** A version as the label and note editor needs it. */
export type WordedVersion = Pick<
  TrackAudioWithAsset,
  "id" | "version" | "label" | "note"
>;

export type VersionUploads = {
  /** The version files going up, and what is left to do for each. */
  queue: ComponentProps<typeof UploadRows>["queue"];
  /** Opens the file picker; what is picked becomes the next versions. */
  openPicker: () => void;
  /** Uploads audio files as the track's next versions, in the order they were made. */
  uploadVersions: (files: File[]) => void;
  /**
   * Splits files let go near the track's attachments: anything that is not
   * audio goes to `attach`, and audio is asked about, since only the person
   * knows a bounce from a stem.
   */
  sortFiles: (files: File[], attach: (files: File[]) => void) => void;
  /** Opens the editor for a version's label and note. */
  editWords: (version: WordedVersion) => void;
};

export const VersionUploadsContext = createContext<VersionUploads | null>(null);

/** The track page's version uploads; null anywhere else, and for a viewer. */
export const useVersionUploads = () => use(VersionUploadsContext);
