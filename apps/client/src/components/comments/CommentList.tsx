"use client";

import {
  canAmend,
  canReply,
  canResolve,
  useCommentBackend,
} from "@/components/comments/comment-backend";
import { useComposeKey } from "@/components/comments/use-compose-key";
import { useDeleteGate } from "@/hooks/use-delete-gate";
import { initials } from "@/lib/utils";
import { ConfirmDeleteDialog } from "@workspace/ui/components/confirm-delete-dialog";
import { useFormat } from "@workspace/ui/components/format-provider";
import { formatTimecode } from "@workspace/ui/lib/format";
import {
  Compose,
  ComposeField,
  ComposeFoot,
  ComposeHint,
  ComposeInput,
  Stamp,
  STAMP_SHAPE,
} from "@/components/comments/compose-ui";
import { AlertCircle, Clock } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { AnimatePresence, m, OPTICAL } from "@workspace/ui/lib/motion";
import { useCoarsePointer } from "@workspace/ui/hooks/use-coarse-pointer";
import { useIsApplePlatform } from "@workspace/ui/hooks/use-apple-platform";
import { cn } from "@workspace/ui/lib/utils";
import {
  ActionError,
  CommentWithReplies,
  CommentWithUser,
} from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import {
  useOptimistic,
  useRef,
  useState,
  useTransition,
  type TransitionStartFunction,
} from "react";
import { toast } from "sonner";

/** Hairline error recovery block rendered when a comment thread fails to load. */
export function CommentErrorBanner({
  error,
  label = "Failed to load comments",
  onRetry,
  className,
}: {
  error: ActionError;
  label?: string;
  onRetry?: () => void;
  className?: string;
}) {
  const detail =
    error.error && error.error !== label
      ? error.error
      : "Check your connection and try again.";

  return (
    <div
      role="alert"
      className={cn(
        "flex items-center justify-between gap-4 rounded-md border border-danger/35",
        "bg-[color-mix(in_oklab,var(--paper)_86%,var(--danger)_14%)] px-4 py-3",
        className
      )}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <AlertCircle
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-danger"
        />
        <div className="min-w-0">
          <p className="text-small font-medium text-ink">{label}</p>
          <p className="mt-0.5 text-small text-ink-soft">{detail}</p>
        </div>
      </div>
      {onRetry && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onRetry}
          className="shrink-0"
        >
          Retry
        </Button>
      )}
    </div>
  );
}

/** Neutral hairline skeleton rows matching CommentItem geometry to avoid layout shift. */
function CommentListSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading comments">
      {[0, 1].map((row) => (
        <div
          key={row}
          className="flex gap-3 border-t border-rule py-3.5 first:border-t-0"
        >
          <Skeleton className="size-7 shrink-0 rounded-full bg-paper-sunk" />
          <div className="min-w-0 flex-1 space-y-2 py-0.5">
            <div className="flex items-center gap-2">
              <Skeleton className="h-3.5 w-24 bg-paper-sunk" />
              <Skeleton className="h-3 w-12 bg-paper-sunk" />
            </div>
            <Skeleton className="h-3.5 w-4/5 bg-paper-sunk" />
            <Skeleton className="h-3 w-2/5 bg-paper-sunk" />
          </div>
        </div>
      ))}
    </div>
  );
}

type OptimisticCommentAction =
  | {
      type: "resolve";
      id: number;
      resolvedAt: string;
      resolverName: string;
    }
  | { type: "reopen"; id: number }
  | { type: "edit"; id: number; content: string }
  | { type: "delete"; id: number }
  | { type: "reply"; parentId: number; reply: CommentWithUser };

function applyOptimisticCommentAction(
  state: CommentWithReplies[],
  action: OptimisticCommentAction
): CommentWithReplies[] {
  switch (action.type) {
    case "resolve":
      return state.map((comment) =>
        comment.id === action.id
          ? {
              ...comment,
              resolvedAt: action.resolvedAt,
              resolver: comment.resolver ?? {
                id: "",
                name: action.resolverName,
                emailVerified: false,
                image: null,
                isAnonymous: null,
                createdAt: action.resolvedAt,
                updatedAt: action.resolvedAt,
              },
            }
          : comment
      );
    case "reopen":
      return state.map((comment) =>
        comment.id === action.id
          ? {
              ...comment,
              resolvedAt: null,
              resolvedBy: null,
              resolver: null,
            }
          : comment
      );
    case "edit":
      return state.map((comment) => {
        if (comment.id === action.id) {
          return { ...comment, content: action.content };
        }
        if (!comment.replies?.some((reply) => reply.id === action.id)) {
          return comment;
        }
        return {
          ...comment,
          replies: comment.replies.map((reply) =>
            reply.id === action.id
              ? { ...reply, content: action.content }
              : reply
          ),
        };
      });
    case "delete":
      return state
        .filter((comment) => comment.id !== action.id)
        .map((comment) => {
          if (!comment.replies?.some((reply) => reply.id === action.id)) {
            return comment;
          }
          return {
            ...comment,
            replies: comment.replies.filter((reply) => reply.id !== action.id),
          };
        });
    case "reply":
      return state.map((comment) =>
        comment.id === action.parentId
          ? {
              ...comment,
              replies: [...(comment.replies ?? []), action.reply],
            }
          : comment
      );
  }
}

export default function CommentList({
  comments,
  loading = false,
  onRetry,
  errorLabel,
  onSeek,
  onChange,
  registerItem,
}: {
  comments: CommentWithReplies[] | ActionError;
  loading?: boolean;
  onRetry?: () => void;
  errorLabel?: string;
  onSeek?: (positionMs: number) => void;
  onChange?: () => void;
  registerItem?: (commentId: number, node: HTMLDivElement | null) => void;
}) {
  if (loading) {
    return <CommentListSkeleton />;
  }

  if (isActionError(comments)) {
    return (
      <CommentErrorBanner
        error={comments}
        label={errorLabel}
        onRetry={onRetry}
      />
    );
  }

  return (
    <CommentThreadList
      comments={comments}
      onSeek={onSeek}
      onChange={onChange}
      registerItem={registerItem}
    />
  );
}

function CommentThreadList({
  comments,
  onSeek,
  onChange,
  registerItem,
}: {
  comments: CommentWithReplies[];
  onSeek?: (positionMs: number) => void;
  onChange?: () => void;
  registerItem?: (commentId: number, node: HTMLDivElement | null) => void;
}) {
  const [optimisticComments, dispatchOptimistic] = useOptimistic(
    comments,
    applyOptimisticCommentAction
  );
  const [, startTransition] = useTransition();
  const tempIdRef = useRef(-1);
  const nextTempId = () => tempIdRef.current--;

  if (optimisticComments.length === 0) {
    return <p className="text-small text-ink-soft">No comments yet.</p>;
  }

  return (
    <div>
      {/* A comment posted after the list was drawn fades in at its place, and
          one that is deleted fades out of it. */}
      <AnimatePresence initial={false}>
        {optimisticComments.map((comment) => (
          <CommentItem
            key={comment.id}
            comment={comment}
            onSeek={onSeek}
            onChange={onChange}
            registerItem={registerItem}
            startTransition={startTransition}
            dispatchOptimistic={dispatchOptimistic}
            nextTempId={nextTempId}
          />
        ))}
      </AnimatePresence>
    </div>
  );
}

/** The actions under a comment: bare buttons that answer on colour alone. */
const COMMENT_ACTIONS = cn(
  "mt-1.5 flex gap-3.5 text-micro text-ink-soft",
  "[&_button]:cursor-pointer [&_button]:border-none [&_button]:bg-transparent",
  "[&_button]:p-0 [&_button]:text-inherit",
  "[&_button:hover]:text-ink",
  "[&_button]:coarse:flex [&_button]:coarse:min-h-11 [&_button]:coarse:items-center"
);

function CommentItem({
  comment,
  isReply = false,
  parentResolved = false,
  onSeek,
  onChange,
  registerItem,
  startTransition,
  dispatchOptimistic,
  nextTempId,
}: {
  comment: CommentWithReplies | CommentWithUser;
  isReply?: boolean;
  parentResolved?: boolean;
  onSeek?: (positionMs: number) => void;
  onChange?: () => void;
  registerItem?: (commentId: number, node: HTMLDivElement | null) => void;
  startTransition: TransitionStartFunction;
  dispatchOptimistic: (action: OptimisticCommentAction) => void;
  nextTempId: () => number;
}) {
  const [editing, setEditing] = useState(false);
  const [replying, setReplying] = useState(false);
  const [replyContent, setReplyContent] = useState("");
  const [content, setContent] = useState(comment.content);
  const [saving, setSaving] = useState(false);
  const [replySubmitting, setReplySubmitting] = useState(false);
  const replySubmittingRef = useRef(false);
  const [toggling, setToggling] = useState(false);

  const backend = useCommentBackend();
  const apple = useIsApplePlatform();
  const coarse = useCoarsePointer();
  const format = useFormat();
  const user = comment.user;

  // Every backend's writes are `written()`, so the route is already re-rendered
  // in the action's own response. `onChange` is for a surface holding its own
  // copy of the thread (the audio rail); everyone else needs nothing here.
  const refresh = onChange ?? (() => {});
  const amendable = canAmend(backend, comment);
  const resolved = comment.resolvedAt != null;
  // A reply is settled along with the thread it sits under.
  const settled = resolved || parentResolved;

  // A rejection that escapes a transition reaches the nearest error boundary and
  // takes the thread, with any unsent draft, down with it, so every write below
  // catches its own.
  const handleToggleResolved = () => {
    const toggle = resolved ? backend.reopen : backend.resolve;
    if (!toggle || toggling) return;
    const optimisticAction: OptimisticCommentAction = resolved
      ? { type: "reopen", id: comment.id }
      : {
          type: "resolve",
          id: comment.id,
          resolvedAt: new Date().toISOString(),
          resolverName: "You",
        };
    setToggling(true);
    startTransition(async () => {
      dispatchOptimistic(optimisticAction);
      try {
        const result = await toggle(comment.id);
        if (isActionError(result)) {
          toast.error(result.error);
          return;
        }
        refresh();
      } catch {
        toast.error(
          resolved ? "Failed to reopen comment" : "Failed to resolve comment"
        );
      } finally {
        setToggling(false);
      }
    });
  };

  const handleSave = () => {
    if (content.trim() === "" || saving) return;
    const nextContent = content;
    setSaving(true);
    setEditing(false);
    startTransition(async () => {
      dispatchOptimistic({
        type: "edit",
        id: comment.id,
        content: nextContent,
      });
      try {
        const result = await backend.update(comment.id, nextContent);
        if (isActionError(result)) {
          toast.error(result.error);
          setEditing(true);
          return;
        }
        refresh();
      } catch {
        toast.error("Failed to save comment");
        setEditing(true);
      } finally {
        setSaving(false);
      }
    });
  };

  const handleCancel = () => {
    setContent(comment.content);
    setEditing(false);
  };

  const handleDelete = () => {
    startTransition(async () => {
      dispatchOptimistic({ type: "delete", id: comment.id });
      try {
        const result = await backend.remove(comment.id);
        if (isActionError(result)) {
          toast.error(result.error);
          return;
        }
        refresh();
      } catch {
        toast.error("Failed to delete comment");
      }
    });
  };
  const deletion = useDeleteGate("comment", handleDelete);

  const handleReply = () => {
    const trimmed = replyContent.trim();
    if (trimmed === "" || replySubmittingRef.current) return;
    replySubmittingRef.current = true;
    setReplySubmitting(true);
    const optimisticReply = {
      id: nextTempId(),
      content: trimmed,
      targetType: comment.targetType,
      targetId: comment.targetId,
      parentId: comment.id,
      positionMs: comment.positionMs,
      createdAt: new Date().toISOString(),
      resolvedAt: null,
      resolvedBy: null,
      resolver: null,
      user: { id: backend.viewerId ?? "", name: "You" },
      viewerCan: { amend: false, resolve: false },
    } as unknown as CommentWithUser;
    startTransition(async () => {
      dispatchOptimistic({
        type: "reply",
        parentId: comment.id,
        reply: optimisticReply,
      });
      try {
        const result = await backend.create({
          targetType: comment.targetType,
          targetId: comment.targetId,
          content: trimmed,
          parentId: comment.id,
          positionMs: comment.positionMs,
        });
        if (isActionError(result)) {
          toast.error(result.error || "Failed to post reply");
          return;
        }
        setReplying(false);
        setReplyContent("");
        refresh();
      } catch {
        toast.error("Failed to post reply");
      } finally {
        replySubmittingRef.current = false;
        setReplySubmitting(false);
      }
    });
  };

  // Only live while `replying`, so the reply box's `mod+Enter` never shadows
  // the root composer's when both happen to hold focus during a transition.
  const replyKey = useComposeKey(handleReply, replying);

  const replies = "replies" in comment ? comment.replies || [] : [];
  const positionMs = comment.positionMs;

  return (
    <m.div
      ref={(node) => registerItem?.(comment.id, node)}
      variants={OPTICAL}
      initial={"hidden"}
      animate={"shown"}
      exit={"leaving"}
    >
      <div
        className={cn(
          "flex gap-3 border-t border-rule py-3.5 first:border-t-0",
          isReply && "ml-10"
        )}
      >
        <span
          className={cn(
            "grid size-7 shrink-0 place-items-center rounded-full text-micro text-ink",
            "bg-[color-mix(in_oklab,var(--art)_22%,var(--paper-sunk))]"
          )}
        >
          {user ? initials(user.name) : "?"}
        </span>
        <div className="min-w-0 flex-1">
          <div className="mb-[0.1875rem] flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span
              className={cn(
                "text-small motion-ink",
                settled ? "text-ink-soft" : "text-ink"
              )}
            >
              {user?.name || "Unknown"}
            </span>
            <span className="text-micro text-ink-soft tabular-nums">
              {format.relative(comment.createdAt)}
            </span>
            {typeof positionMs === "number" && onSeek && (
              <Stamp
                onClick={() => onSeek(positionMs)}
                title="Jump to this point"
              >
                <Clock aria-hidden="true" />
                {formatTimecode(positionMs)}
              </Stamp>
            )}
            {comment.resolvedAt != null && (
              <span
                className={cn(
                  STAMP_SHAPE,
                  "bg-paper-sunk text-ink-soft motion-ink"
                )}
              >
                Resolved · {comment.resolver?.name || "Unknown"} ·{" "}
                {format.relative(comment.resolvedAt)}
              </span>
            )}
          </div>

          {editing ? (
            <div className="flex flex-col gap-2">
              <ComposeField className="py-1.5">
                <ComposeInput
                  aria-label={isReply ? "Edit reply" : "Edit comment"}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  rows={3}
                  autoFocus
                />
              </ComposeField>
              <div className={COMMENT_ACTIONS}>
                <button onClick={handleSave} disabled={saving}>
                  Save
                </button>
                <button onClick={handleCancel} disabled={saving}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <>
              <p className="text-small/[1.65] [overflow-wrap:anywhere] whitespace-pre-wrap text-ink-soft">
                {comment.content}
              </p>
              <div className={COMMENT_ACTIONS}>
                {!isReply && canReply(backend) && (
                  <button onClick={() => setReplying((r) => !r)}>Reply</button>
                )}
                {!isReply && canResolve(backend, comment) && (
                  <button onClick={handleToggleResolved} disabled={toggling}>
                    {resolved ? "Reopen" : "Resolve"}
                  </button>
                )}
                {amendable && (
                  <>
                    <button
                      onClick={() => {
                        setContent(comment.content);
                        setEditing(true);
                      }}
                    >
                      Edit
                    </button>
                    <button onClick={() => deletion.request()}>Delete</button>
                    <ConfirmDeleteDialog
                      {...deletion.dialog}
                      title={
                        isReply ? "Delete this reply?" : "Delete this comment?"
                      }
                      description={
                        replies.length > 0
                          ? "Its replies go with it. This cannot be undone."
                          : undefined
                      }
                    />
                  </>
                )}
              </div>

              {replying && (
                <Compose {...replyKey.focusProps}>
                  <ComposeField>
                    <ComposeInput
                      aria-label="Write a reply"
                      onKeyDown={replyKey.onKeyDown}
                      value={replyContent}
                      onChange={(e) => setReplyContent(e.target.value)}
                      placeholder={
                        coarse
                          ? "Write a reply…"
                          : `Write a reply… (${apple ? "⌘+Enter" : "Ctrl+Enter"} to post)`
                      }
                      rows={2}
                      autoFocus
                    />
                    <ComposeFoot>
                      <ComposeHint />
                      <button
                        className="flex items-center text-small coarse:min-h-11"
                        onClick={handleReply}
                        disabled={replySubmitting || replyContent.trim() === ""}
                      >
                        Reply
                      </button>
                    </ComposeFoot>
                  </ComposeField>
                </Compose>
              )}
            </>
          )}
        </div>
      </div>

      {replies.map((reply) => (
        <CommentItem
          key={reply.id}
          comment={{ ...reply } as CommentWithReplies}
          isReply
          parentResolved={resolved}
          onChange={onChange}
          registerItem={registerItem}
          startTransition={startTransition}
          dispatchOptimistic={dispatchOptimistic}
          nextTempId={nextTempId}
        />
      ))}
    </m.div>
  );
}
