"use client";

import { useNowPlaying } from "@/components/music-player/now-playing-context";
import dynamic from "next/dynamic";
import { useState } from "react";

// A dialog, a drag gesture and a sortable queue: a chunk worth keeping out of
// every page for a surface most sessions never open.
const loadNowPlaying = () => import("./NowPlaying");

const NowPlaying = dynamic(loadNowPlaying, { ssr: false });

/** Warms the NowPlaying chunk ahead of opening the sheet. */
export function preloadNowPlaying() {
  void loadNowPlaying().catch(() => {});
}

/**
 * Mounts the full now-playing view on its first open and keeps it mounted,
 * shut, afterwards so subsequent opens can morph the dock's cover directly
 * into the sheet without suspending.
 */
export function NowPlayingHost() {
  const { open } = useNowPlaying();
  const [everOpened, setEverOpened] = useState(false);

  // Latching during render rather than in an effect: the import starts on the
  // render that opens the view, not a commit later.
  if (open && !everOpened) setEverOpened(true);

  return everOpened ? <NowPlaying /> : null;
}
