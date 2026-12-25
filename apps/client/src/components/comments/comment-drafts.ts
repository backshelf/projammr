"use client";

import {
  type CommentBackend,
  useCommentBackend,
} from "@/components/comments/comment-backend";
import { scopeKeyForBackend } from "@/components/comments/comment-scope";
import { useCallback, useMemo, useSyncExternalStore } from "react";

/**
 * Something half written about a target. `positionMs` is the moment it is
 * about, `null` for the whole of it, and `undefined` while nobody has said and
 * no moment was caught.
 */
type CommentDraft = {
  content: string;
  positionMs?: number | null;
};

const EMPTY: CommentDraft = Object.freeze({ content: "" });

/**
 * What people have half written, kept for as long as the tab is. A composer
 * comes and goes with its panel, its version and its page; the words in it
 * stay until they are posted or deleted. Signing out reloads the page, which
 * clears them.
 */
const drafts = new Map<string, CommentDraft>();
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((listener) => listener());

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** What a draft is of: a comment on a target, a reply to one, or an edit. */
type DraftOf =
  | { targetType: string; targetId: number }
  | { reply: number }
  | { edit: number };

function draftKey(backend: CommentBackend, of: DraftOf): string {
  const what =
    "reply" in of
      ? `reply:${of.reply}`
      : "edit" in of
        ? `edit:${of.edit}`
        : `${of.targetType}:${of.targetId}`;
  return `${scopeKeyForBackend(backend)}:${what}`;
}

export function writeDraft(
  backend: CommentBackend,
  of: DraftOf,
  draft: CommentDraft | null
) {
  const key = draftKey(backend, of);
  if (draft) drafts.set(key, draft);
  else if (!drafts.delete(key)) return;
  emit();
}

export const readDraft = (backend: CommentBackend, of: DraftOf): CommentDraft =>
  drafts.get(draftKey(backend, of)) ?? EMPTY;

/** Drops every draft (for tests). */
export function resetDrafts() {
  drafts.clear();
  emit();
}

/** The draft of one comment, and how to write it. */
export function useCommentDraft(of: DraftOf) {
  const backend = useCommentBackend();
  const key = draftKey(backend, of);
  const draft = useSyncExternalStore(
    subscribe,
    () => drafts.get(key) ?? EMPTY,
    () => EMPTY
  );

  const write = useCallback(
    (next: CommentDraft | null) => {
      if (next) drafts.set(key, next);
      else if (!drafts.delete(key)) return;
      emit();
    },
    [key]
  );
  /** Changes part of the draft as it stands now, not as it was last drawn. */
  const change = useCallback(
    (part: Partial<CommentDraft>) =>
      write({ ...(drafts.get(key) ?? EMPTY), ...part }),
    [key, write]
  );

  return useMemo(() => ({ draft, write, change }), [draft, write, change]);
}

/** Which of these targets of one type hold unposted words, in the order given. */
export function useDraftedTargets(
  targetType: string,
  targetIds: readonly number[]
): number[] {
  const backend = useCommentBackend();
  const drafted = useSyncExternalStore(
    subscribe,
    () =>
      targetIds
        .filter(
          (targetId) =>
            readDraft(backend, { targetType, targetId }).content.trim() !== ""
        )
        .join(","),
    () => ""
  );
  return useMemo(
    () => (drafted === "" ? [] : drafted.split(",").map(Number)),
    [drafted]
  );
}
