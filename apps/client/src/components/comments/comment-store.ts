"use client";

import type { CommentBackend } from "@/components/comments/comment-backend";
import { scopeKeyForBackend } from "@/components/comments/comment-scope";
import type { ActionError, CommentWithReplies } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";

type CommentThreadStatus = "idle" | "loading" | "ready" | "error";

type CommentThreadEntry = {
  status: CommentThreadStatus;
  comments: CommentWithReplies[];
  error: ActionError | null;
};

export const IDLE_COMMENT_ENTRY: CommentThreadEntry = Object.freeze({
  status: "idle",
  comments: [],
  error: null,
});

/** Builds a collision-free cache key for one backend scope and audio version. */
export function commentStoreKey(
  backend: CommentBackend,
  trackAudioId: number
): string {
  return `${scopeKeyForBackend(backend)}:${trackAudioId}`;
}

type EntryMeta = {
  seq: number;
  inFlight: Promise<void> | null;
  /** Nobody was watching the thread since it was read, so it may have moved on. */
  stale: boolean;
};

type AudioCommentStore = {
  getSnapshot: (key: string) => CommentThreadEntry;
  getServerSnapshot: () => CommentThreadEntry;
  subscribe: (key: string, listener: () => void) => () => void;
  /**
   * Loads a thread if idle, deduplicating concurrent in-flight fetches. One
   * that was read earlier and then left is shown and read again behind it.
   */
  load: (
    key: string,
    trackAudioId: number,
    backend: CommentBackend
  ) => Promise<void>;
  /** Forces a fresh fetch, invalidating older in-flight responses and broadcasting updates. */
  reload: (
    key: string,
    trackAudioId: number,
    backend: CommentBackend
  ) => Promise<void>;
  /**
   * Has a thread changed elsewhere read again: at once where it is on screen,
   * and the next time it is asked for where it is not.
   */
  expire: (key: string, trackAudioId: number, backend: CommentBackend) => void;
  /** Clears all cached entries and in-flight tracking (intended for tests). */
  reset: () => void;
};

function toActionError(err: unknown): ActionError {
  return {
    error:
      err instanceof Error && err.message.trim() !== ""
        ? err.message
        : "Failed to load comments",
  };
}

/**
 * Shared external store for audio version comment threads, subscribed via
 * `useSyncExternalStore`. Keyed by backend scope + `trackAudioId` so Track,
 * NowPlaying, and Share surfaces stay synchronized without cross-scope leaks.
 */
export function createCommentStore(): AudioCommentStore {
  const entries = new Map<string, CommentThreadEntry>();
  const metaByKey = new Map<string, EntryMeta>();
  const listenersByKey = new Map<string, Set<() => void>>();

  function emit(key: string) {
    const listeners = listenersByKey.get(key);
    if (!listeners) return;
    for (const listener of listeners) listener();
  }

  function setEntry(key: string, next: CommentThreadEntry) {
    entries.set(key, next);
    emit(key);
  }

  function fetchThread(
    key: string,
    trackAudioId: number,
    backend: CommentBackend,
    force: boolean
  ): Promise<void> {
    if (trackAudioId <= 0) return Promise.resolve();

    const existingEntry = entries.get(key);
    let meta = metaByKey.get(key);
    if (!meta) {
      meta = { seq: 0, inFlight: null, stale: false };
      metaByKey.set(key, meta);
    }

    if (!force) {
      if (meta.inFlight) return meta.inFlight;
      if (
        !meta.stale &&
        (existingEntry?.status === "ready" || existingEntry?.status === "error")
      ) {
        return Promise.resolve();
      }
    }

    meta.stale = false;
    const seq = ++meta.seq;
    // Keep already-loaded comments visible during background refreshes after a
    // mutation, while clearing empty/errored state so initial loads and retries
    // render loading skeletons.
    setEntry(key, {
      status: "loading",
      comments: existingEntry?.status === "ready" ? existingEntry.comments : [],
      error: null,
    });

    const currentMeta = meta;
    const promise = (async () => {
      try {
        const result = await backend.list("track_audio", trackAudioId);
        if (currentMeta.seq !== seq) return;
        if (isActionError(result)) {
          setEntry(key, {
            status: "error",
            comments: [],
            error: result,
          });
        } else {
          setEntry(key, {
            status: "ready",
            comments: result,
            error: null,
          });
        }
      } catch (err) {
        if (currentMeta.seq !== seq) return;
        setEntry(key, {
          status: "error",
          comments: [],
          error: toActionError(err),
        });
      } finally {
        if (currentMeta.seq === seq) {
          currentMeta.inFlight = null;
        }
      }
    })();

    currentMeta.inFlight = promise;
    return promise;
  }

  return {
    getSnapshot: (key) => entries.get(key) ?? IDLE_COMMENT_ENTRY,
    getServerSnapshot: () => IDLE_COMMENT_ENTRY,
    subscribe: (key, listener) => {
      let listeners = listenersByKey.get(key);
      if (!listeners) {
        listeners = new Set();
        listenersByKey.set(key, listeners);
      }
      listeners.add(listener);
      return () => {
        const current = listenersByKey.get(key);
        if (!current) return;
        current.delete(listener);
        if (current.size > 0) return;
        listenersByKey.delete(key);
        const meta = metaByKey.get(key);
        if (meta) meta.stale = true;
      };
    },
    load: (key, trackAudioId, backend) =>
      fetchThread(key, trackAudioId, backend, false),
    reload: (key, trackAudioId, backend) =>
      fetchThread(key, trackAudioId, backend, true),
    expire: (key, trackAudioId, backend) => {
      if (listenersByKey.has(key)) {
        void fetchThread(key, trackAudioId, backend, true);
        return;
      }
      const meta = metaByKey.get(key);
      if (meta) meta.stale = true;
    },
    reset: () => {
      const keys = new Set([...entries.keys(), ...listenersByKey.keys()]);
      entries.clear();
      metaByKey.clear();
      for (const key of keys) emit(key);
    },
  };
}

export const audioCommentStore = createCommentStore();
