"use client";

import CommentCompose from "@/components/comments/CommentCompose";
import CommentList from "@/components/comments/CommentList";
import { excerptOf } from "@/components/comments/excerpt";
import { authorName } from "@/components/comments/CommentAuthor";
import { useComposeTime } from "@/components/comments/use-compose-time";
import { commentHref } from "@/lib/comment-href";
import {
  useHeardOffset,
  useHeardTrack,
  usePlayerActions,
} from "@/components/music-player/player-hooks";
import {
  useCommentBackend,
  type CommentBackend,
} from "@/components/comments/comment-backend";
import {
  audioCommentStore,
  commentStoreKey,
  IDLE_COMMENT_ENTRY,
} from "@/components/comments/comment-store";
import type {
  ActionError,
  CommentWithReplies,
  CommentWithUser,
} from "@workspace/api/api";
import {
  type Ref,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";

/** The version of a track a thread is on, for a link to a comment in it. */
export type VersionPlace = { trackId: number; version: number };

/** The address of any comment on one version; undefined where it has none to give. */
export function useVersionCommentHref(place: VersionPlace | undefined) {
  const trackId = place?.trackId;
  const version = place?.version;
  return useMemo(
    () =>
      trackId == null || version == null
        ? undefined
        : (comment: CommentWithReplies | CommentWithUser) =>
            commentHref(
              comment.projectId,
              {
                type: "track",
                id: trackId,
                version,
                positionMs: comment.positionMs,
              },
              comment.id
            ),
    [trackId, version]
  );
}

/**
 * Comments pinned to a point in one audio version. Markers for these are drawn
 * by TrackAudioSection, which owns the scrubber; this component owns the
 * threads and hands their positions upward.
 */
export function AudioCommentSection({
  trackAudioId,
  assetId,
  comments,
  loading = false,
  onRetry,
  errorLabel,
  onCommentsChange,
  registerScrollTarget,
  onSeek,
  composerRef,
  composerBelow = false,
  durationMs,
  place,
  linkedId,
}: {
  /** The composer's textarea, for a caller that moves focus into it. */
  composerRef?: Ref<HTMLTextAreaElement>;
  trackAudioId: number;
  assetId: number;
  comments: CommentWithReplies[] | ActionError;
  loading?: boolean;
  onRetry?: () => void;
  errorLabel?: string;
  onCommentsChange: () => void;
  registerScrollTarget: (
    commentId: number,
    node: HTMLDivElement | null
  ) => void;
  /** What following a timecode means here. Without one, a timecode leads
   *  somewhere only while this audio is the loaded one. */
  onSeek?: (positionMs: number) => void;
  /** Puts the threads first and the composer after them. */
  composerBelow?: boolean;
  durationMs?: number | null;
  /** Where the version is, for a surface whose comments can be linked to. */
  place?: VersionPlace;
  /** The comment a link led here for. */
  linkedId?: number | null;
}) {
  const { seek } = usePlayerActions();
  const heard = useHeardTrack();
  const offset = useHeardOffset();

  const isLoaded = heard?.asset.id === assetId;
  const time = useComposeTime(assetId, durationMs);
  const hrefOf = useVersionCommentHref(place);

  const handleSeek = useCallback(
    (positionMs: number) => {
      if (!isLoaded) return;
      seek(Math.max(0, positionMs / 1000 - offset));
    },
    [isLoaded, seek, offset]
  );

  const composer = (
    <CommentCompose
      entityType="track_audio"
      entityId={trackAudioId}
      inputRef={composerRef}
      time={time}
      onPosted={onCommentsChange}
    />
  );

  return (
    <div>
      {!composerBelow && <div className="mb-4">{composer}</div>}
      <CommentList
        comments={comments}
        loading={loading}
        onRetry={onRetry ?? onCommentsChange}
        errorLabel={errorLabel}
        onSeek={onSeek ?? (isLoaded ? handleSeek : undefined)}
        onChange={onCommentsChange}
        registerItem={registerScrollTarget}
        linkedId={linkedId}
        hrefOf={hrefOf}
      />
      {composerBelow && composer}
    </div>
  );
}

const getServerSnapshot = () => IDLE_COMMENT_ENTRY;

/** Subscribes to the shared store for one audio version and fetches when idle. */
const useAudioComments = (trackAudioId: number, backend?: CommentBackend) => {
  const contextBackend = useCommentBackend();
  const activeBackend = backend ?? contextBackend;
  const key =
    trackAudioId > 0 ? commentStoreKey(activeBackend, trackAudioId) : null;

  const subscribe = useCallback(
    (listener: () => void) =>
      key ? audioCommentStore.subscribe(key, listener) : () => {},
    [key]
  );
  const getSnapshot = useCallback(
    () => (key ? audioCommentStore.getSnapshot(key) : IDLE_COMMENT_ENTRY),
    [key]
  );

  const entry = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    if (!key || trackAudioId <= 0) return;
    void audioCommentStore.load(key, trackAudioId, activeBackend);
  }, [key, trackAudioId, activeBackend]);

  const reload = useCallback(() => {
    if (!key || trackAudioId <= 0) return;
    void audioCommentStore.reload(key, trackAudioId, activeBackend);
  }, [key, trackAudioId, activeBackend]);

  const status = trackAudioId > 0 ? entry.status : "idle";
  const loading =
    trackAudioId > 0 &&
    (entry.status === "idle" ||
      (entry.status === "loading" && entry.comments.length === 0));

  return {
    comments: entry.comments,
    status,
    loading,
    error: entry.error,
    reload,
  };
};

/**
 * One audio version's threads, plus the two things every surface showing them
 * beside a waveform needs: the positions to pin above it, and a way to scroll
 * to the thread a pin belongs to.
 */
export const useCommentThread = (
  trackAudioId: number,
  backend?: CommentBackend
) => {
  const { comments, status, loading, error, reload } = useAudioComments(
    trackAudioId,
    backend
  );
  const threadNodesRef = useRef(new Map<number, HTMLDivElement>());

  const commentMarks = useMemo(
    () =>
      comments
        .filter(
          (comment): comment is typeof comment & { positionMs: number } =>
            typeof comment.positionMs === "number"
        )
        .map((comment) => ({
          id: comment.id,
          positionMs: comment.positionMs,
          author: authorName(comment),
          excerpt: excerptOf(comment.content),
          resolved: comment.resolvedAt != null,
          resolvedBy: comment.resolver?.name,
        })),
    [comments]
  );

  const registerScrollTarget = useCallback(
    (commentId: number, node: HTMLDivElement | null) => {
      if (node) threadNodesRef.current.set(commentId, node);
      else threadNodesRef.current.delete(commentId);
    },
    []
  );

  // A thread may have no node yet — the panel it lives in has to open first —
  // so the scroll waits a frame for the content to mount.
  const scrollToComment = useCallback((commentId: number) => {
    requestAnimationFrame(() => {
      threadNodesRef.current.get(commentId)?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    });
  }, []);

  // Stable between renders, so a context built on the thread (the share
  // room's) only changes when the thread does.
  return useMemo(
    () => ({
      comments,
      status,
      loading,
      error,
      reload,
      commentMarks,
      registerScrollTarget,
      scrollToComment,
    }),
    [
      comments,
      status,
      loading,
      error,
      reload,
      commentMarks,
      registerScrollTarget,
      scrollToComment,
    ]
  );
};
