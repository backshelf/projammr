"use client";

import { useCommentBackend } from "@/components/comments/comment-backend";
import {
  useCommentDraft,
  writeDraft,
} from "@/components/comments/comment-drafts";
import {
  Compose,
  ComposeField,
  ComposeFoot,
  ComposeHint,
} from "@/components/comments/compose-ui";
import { MentionInput } from "@/components/comments/MentionInput";
import { TimeChip } from "@/components/comments/TimeChip";
import { useComposeKey } from "@/components/comments/use-compose-key";
import { isActionError } from "@workspace/api/lib/action-result";
import { useIsApplePlatform } from "@workspace/ui/hooks/use-apple-platform";
import {
  type FocusEvent,
  type ReactNode,
  type Ref,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

export type CommentEntityType =
  "project" | "collection" | "track" | "session" | "track_audio";

/** How a composer on something with a timeline knows the time. */
export type ComposeTime = {
  /** The player's time in this version in milliseconds, or null while it is not loaded. */
  now: () => number | null;
  /** Whether opening the composer takes the player's time by itself. */
  catches: boolean;
  durationMs?: number | null;
};

/**
 * Writes a comment on one target. One line until somebody writes in it, then
 * the field, what it is about and the send button. What is typed is a draft
 * kept outside the component, so closing the panel, changing version or leaving
 * the page does not lose it.
 *
 * The moment is caught when the composer opens and stays put while the music
 * plays on; from then only the time chip changes it.
 */
export default function CommentCompose({
  entityType,
  entityId,
  time,
  destination,
  onPosted,
  inputRef,
}: {
  entityType: CommentEntityType;
  entityId: number;
  /** Given for a target with a timeline; others take no time. */
  time?: ComposeTime;
  /** A control beside the time saying where the comment goes, where there is a choice. */
  destination?: ReactNode;
  onPosted?: () => void;
  /** The composer's textarea, for a caller that moves focus into it. */
  inputRef?: Ref<HTMLTextAreaElement>;
}) {
  const backend = useCommentBackend();
  const apple = useIsApplePlatform();
  const target = { targetType: entityType, targetId: entityId };
  const { draft, write, change } = useCommentDraft(target);
  const { content } = draft;
  const positionMs = time ? (draft.positionMs ?? null) : null;

  const [saving, setSaving] = useState(false);
  const [within, setWithin] = useState(false);
  const submittingRef = useRef(false);
  const localInputRef = useRef<HTMLTextAreaElement>(null);

  useImperativeHandle(
    inputRef,
    () => localInputRef.current as HTMLTextAreaElement,
    []
  );

  const handleSubmit = async () => {
    if (content.trim() === "" || submittingRef.current) return;
    submittingRef.current = true;
    setSaving(true);
    try {
      const result = await backend.create({
        ...target,
        content: content.trim(),
        positionMs,
      });

      if (isActionError(result)) {
        toast.error(result.error || "Failed to post comment");
        return;
      }

      // The next comment on the same target catches its own moment.
      writeDraft(backend, target, null);
      onPosted?.();
    } catch {
      toast.error("Failed to post comment");
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  };

  const composeKey = useComposeKey(handleSubmit);

  const catchTime = () => {
    if (!time?.catches || draft.positionMs !== undefined || content !== "") {
      return;
    }
    const at = time.now();
    if (at !== null) change({ positionMs: at });
  };

  const handleFocus = () => {
    composeKey.focusProps.onFocus();
    setWithin(true);
  };

  const handleBlur = (event: FocusEvent<HTMLElement>) => {
    composeKey.focusProps.onBlur(event);
    if (event.currentTarget.contains(event.relatedTarget)) return;
    // Another window took the focus; this composer still has it here.
    if (document.activeElement === event.target) return;
    setWithin(false);
    if (content.trim() === "") write(null);
  };

  const open = within || content !== "" || draft.positionMs !== undefined;

  return (
    <Compose onFocus={handleFocus} onBlur={handleBlur}>
      <ComposeField>
        <MentionInput
          ref={localInputRef}
          aria-label="Write a comment"
          onKeyDown={composeKey.onKeyDown}
          value={content}
          readOnly={saving}
          onValueChange={(next) => {
            catchTime();
            change({ content: next });
          }}
          onFocus={catchTime}
          placeholder="Write a comment…"
          rows={open ? 2 : 1}
          className={open ? undefined : "min-h-6"}
        />
        {open && (
          <ComposeFoot
            // Pressing a control here leaves the caret, and on a phone the
            // keyboard, where they are. A field in the row still takes focus.
            onMouseDown={(event) => {
              if (!(event.target instanceof HTMLInputElement)) {
                event.preventDefault();
              }
            }}
          >
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
              {time && (
                <TimeChip
                  positionMs={positionMs}
                  onChange={(next) => change({ positionMs: next })}
                  onSettled={() => localInputRef.current?.focus()}
                  now={time.now}
                  durationMs={time.durationMs}
                />
              )}
              {destination}
              <ComposeHint className="coarse:hidden">
                {apple ? "⌘+Enter to post" : "Ctrl+Enter to post"}
              </ComposeHint>
            </div>
            <button
              type="button"
              className="flex shrink-0 cursor-pointer items-center text-small focus-visible:focus-ring coarse:min-h-11"
              onClick={handleSubmit}
              disabled={saving || content.trim() === ""}
            >
              {saving ? "Posting…" : "Comment"}
            </button>
          </ComposeFoot>
        )}
      </ComposeField>
    </Compose>
  );
}
