"use client";

import type { DitHolder } from "@/components/session/open-in-daw";
import { useSyncExternalStore } from "react";

export type TrackStudioActions = {
  openStudio: () => void;
  openInDaw: (() => void) | null;
};

let current: TrackStudioActions | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function registerTrackStudioActions(
  actions: TrackStudioActions
): () => void {
  current = actions;
  emit();
  return () => {
    if (current === actions) {
      current = null;
      emit();
    }
  };
}

export function useTrackStudioActions(): TrackStudioActions | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => null
  );
}

type RepoHolderEntry = { repoId: number; holder: DitHolder | null };
let repoHolder: RepoHolderEntry | null = null;
const repoHolderListeners = new Set<() => void>();

function emitRepoHolder() {
  for (const listener of repoHolderListeners) listener();
}

/**
 * Shares the resolved dit holder for a track's main repo from the always-mounted
 * rail block so `TrackStudioDrawer` can register a live `openInDaw` command
 * action before the drawer is ever opened.
 */
export function registerTrackStudioRepoHolder(
  repoId: number,
  holder: DitHolder | null
): () => void {
  const entry: RepoHolderEntry = { repoId, holder };
  repoHolder = entry;
  emitRepoHolder();
  return () => {
    if (repoHolder === entry) {
      repoHolder = null;
      emitRepoHolder();
    }
  };
}

export function useTrackStudioRepoHolder(
  repoId: number | null
): DitHolder | null {
  return useSyncExternalStore(
    (listener) => {
      repoHolderListeners.add(listener);
      return () => repoHolderListeners.delete(listener);
    },
    () =>
      repoId != null && repoHolder?.repoId === repoId
        ? repoHolder.holder
        : null,
    () => null
  );
}
