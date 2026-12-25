"use client";

import { createContext, use } from "react";

export type AudioImport = {
  /** Opens the file picker, then the review of what the files will become. */
  openPicker: () => void;
  /** Opens the review for files already in hand. */
  importFiles: (files: File[]) => void;
};

export const AudioImportContext = createContext<AudioImport | null>(null);

/** The surrounding audio import; null outside one, and for a viewer. */
export const useAudioImport = () => use(AudioImportContext);
