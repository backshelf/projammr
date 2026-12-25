"use client";

import "@workspace/ui/styles/doc-prose.css";
import { saveRichText } from "@/actions/save-description";
import { ReadOnlyBlocks } from "@/components/editing/ReadOnlyBlocks";
import { useTheme } from "@/components/theme/AppThemeProvider";
import { useProjectRole } from "@/hooks/use-project-role";
import { isActionError } from "@workspace/api/lib/action-result";
import type {
  BlockEditorProps,
  EditorVariant,
} from "@workspace/ui/components/block-editor";
import { useSectionRevealed } from "@workspace/ui/components/layout/empty-section";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import {
  isBlankDocument,
  parseInitialValue,
} from "@workspace/ui/lib/block-document";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import { REVEAL_FOCUS } from "@workspace/ui/lib/reveal-focus";
import { cn } from "@workspace/ui/lib/utils";
import dynamic from "next/dynamic";
import {
  type ComponentType,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

const BlockNoteEditor: ComponentType<BlockEditorProps> = dynamic(
  () =>
    import("@workspace/ui/components/block-editor").then(
      (next) => next.BlockEditor
    ),
  { ssr: false }
);

type SaveStatus = "idle" | "saving" | "saved" | "error";

interface DescriptionProps {
  text: string;
  entityType: "project" | "collection" | "track" | "session";
  entityId: number;
  fieldName?: string;
  label?: string;
  placeholder?: string;
  variant?: EditorVariant;
  /** Told once the edits are saved, for a caller that holds the text itself. */
  onSaved?: () => void;
}

export default function Description({
  text,
  entityType,
  entityId,
  fieldName = "notes",
  label,
  placeholder,
  variant = "document",
  onSaved,
}: DescriptionProps) {
  // The document lives in refs, not state: nothing here renders it — the
  // editor owns its own document from the moment it mounts and never re-reads
  // `value` — so holding it in state would re-render the whole editor on
  // every keystroke to display the same thing. Saves are serialized through a
  // single-flight queue: at most one PATCH is in flight at a time, edits made
  // while saving coalesce into one trailing save after the active request
  // settles, and unmount flushes deduplicate against the in-flight payload.
  const dirtyPayloadRef = useRef<string | null>(null);
  const inFlightPayloadRef = useRef<string | null>(null);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const mountedRef = useRef(true);
  const onSavedRef = useLatestRef(onSaved);

  const { resolvedTheme } = useTheme();
  const projectRole = useProjectRole();
  const canEdit = projectRole?.can("editor") ?? false;
  const revealed = useSectionRevealed();

  // Mount the rich BlockNote editor only on explicit edit intent (or when the
  // empty section was just opened from the add line), keeping viewers and
  // resting entity pages on lightweight static prose.
  const [editing, setEditing] = useState(() => canEdit && revealed);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);

  const parsedBlocks = useMemo(() => parseInitialValue(text), [text]);
  const isEmpty = useMemo(() => isBlankDocument(parsedBlocks), [parsedBlocks]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (saveStatus !== "saved") return;
    const timer = setTimeout(() => {
      if (mountedRef.current) setSaveStatus("idle");
    }, 2500);
    return () => clearTimeout(timer);
  }, [saveStatus]);

  // Warn before unloading while edits have not yet been saved cleanly.
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (
        dirtyPayloadRef.current === null &&
        inFlightPayloadRef.current === null
      ) {
        return;
      }
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  const retryRef = useRef<() => void>(() => {});

  const doSave = useCallback(
    async function flush(): Promise<void> {
      if (inFlightRef.current) return inFlightRef.current;
      const payload = dirtyPayloadRef.current;
      if (payload === null) return;

      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = undefined;
      }

      dirtyPayloadRef.current = null;
      inFlightPayloadRef.current = payload;

      if (mountedRef.current) {
        setSaveStatus("saving");
        setSaveError(null);
      }

      let finished = false;
      const run = (async () => {
        let failedMessage: string | null = null;
        try {
          const result = await saveRichText(
            entityType,
            entityId,
            fieldName,
            payload
          );
          if (isActionError(result)) {
            failedMessage = result.error;
          }
        } catch (error) {
          failedMessage =
            error instanceof Error ? error.message : "Failed to save changes";
        } finally {
          finished = true;
          inFlightRef.current = null;
          inFlightPayloadRef.current = null;
        }

        if (failedMessage !== null) {
          if (dirtyPayloadRef.current === null) {
            dirtyPayloadRef.current = payload;
          }
          if (mountedRef.current) {
            setSaveStatus("error");
            setSaveError(failedMessage);
          }
          toast.error(failedMessage, {
            action: { label: "Retry", onClick: () => retryRef.current() },
          });
          return;
        }

        if (dirtyPayloadRef.current !== null) {
          if (mountedRef.current) {
            setSaveStatus("saving");
            setSaveError(null);
          }
          await flush();
          return;
        }

        if (mountedRef.current) {
          setSaveStatus("saved");
          setSaveError(null);
        }
        onSavedRef.current?.();
      })();

      if (!finished) inFlightRef.current = run;
      return run;
    },
    [entityType, entityId, fieldName, onSavedRef]
  );

  useEffect(() => {
    retryRef.current = () => {
      void doSave();
    };
  }, [doSave]);

  const handleChange = useCallback(
    (json: string) => {
      dirtyPayloadRef.current =
        inFlightPayloadRef.current === json ? null : json;

      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        void doSave();
      }, 1500);
    },
    [doSave]
  );

  // Bound once, on mount: re-running this effect would fire its cleanup — and
  // so an unwanted save — every time `doSave`'s identity changed. The cleanup
  // calls the latest `doSave` through an effect event instead.
  const saveUnsavedEdits = useEffectEvent(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = undefined;
    }
    // Not awaited: navigating away unmounts this, and blocking the
    // navigation on the round trip would be visible as a stall. If a save is
    // already in flight, it will drain any newer dirty draft on completion.
    if (dirtyPayloadRef.current !== null && !inFlightRef.current) {
      void doSave();
    }
  });
  useEffect(() => () => saveUnsavedEdits(), []);

  const enterEdit = useCallback(() => {
    if (canEdit) setEditing(true);
  }, [canEdit]);

  const statusIndicator = (
    <span
      role="status"
      aria-live="polite"
      className={
        saveStatus === "idle"
          ? "sr-only"
          : "inline-flex items-center gap-2 text-micro tabular-nums"
      }
    >
      {saveStatus === "saving" && (
        <span className="text-ink-soft">Saving…</span>
      )}
      {saveStatus === "saved" && <span className="text-ink-soft">Saved</span>}
      {saveStatus === "error" && (
        <>
          <span className="text-danger" title={saveError ?? undefined}>
            Error
          </span>
          <button
            type="button"
            onClick={() => void doSave()}
            className="cursor-pointer rounded-sm text-art underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-art focus-visible:outline-hidden"
          >
            Retry
          </button>
        </>
      )}
    </span>
  );

  const editButton =
    canEdit && !editing ? (
      <button
        type="button"
        onClick={enterEdit}
        className="relative cursor-pointer rounded-sm text-micro text-ink-soft transition-opacity hover:text-ink focus-visible:ring-2 focus-visible:ring-art focus-visible:outline-hidden fine:opacity-0 fine:group-hover/doc:opacity-100 fine:focus-visible:opacity-100 coarse:after:absolute coarse:after:-inset-3.5"
      >
        Edit
      </button>
    ) : null;

  const hasVisibleAction = saveStatus !== "idle" || editButton !== null;
  const headerAction = (
    <span
      className={
        hasVisibleAction ? "inline-flex items-center gap-3" : "sr-only"
      }
    >
      {statusIndicator}
      {editButton}
    </span>
  );

  return (
    <div className={"group/doc flex h-full w-full max-w-full flex-col"}>
      {label ? (
        <SectionHead action={headerAction}>{label}</SectionHead>
      ) : (
        <div className={hasVisibleAction ? "mb-1 flex justify-end" : "sr-only"}>
          {headerAction}
        </div>
      )}
      {/* No explicit width: `.doc-surface` bleeds into the gutter with a
          negative inline margin, and a 100% width would pin its right edge and
          shift the whole box left instead of widening it. */}
      <div
        className={cn(
          "doc flex-1",
          canEdit && "doc-surface",
          canEdit && !editing && "cursor-text"
        )}
        data-variant={variant}
        {...REVEAL_FOCUS}
        onClick={
          canEdit && !editing
            ? (event) => {
                if ((event.target as HTMLElement).closest("a, button")) return;
                enterEdit();
              }
            : undefined
        }
      >
        {editing && canEdit ? (
          <BlockNoteEditor
            variant={variant}
            value={text}
            onChange={handleChange}
            editable={canEdit}
            theme={resolvedTheme === "dark" ? "dark" : "light"}
            placeholder={placeholder || "Write something…"}
            ariaLabel={
              label || (fieldName === "notes" ? "Notes" : "Description")
            }
          />
        ) : isEmpty ? (
          canEdit ? (
            <button
              type="button"
              onClick={enterEdit}
              className="w-full cursor-text rounded-sm text-left text-body text-ink-faint italic focus-visible:ring-2 focus-visible:ring-art focus-visible:outline-hidden"
            >
              {placeholder || "Write something…"}
            </button>
          ) : null
        ) : (
          <ReadOnlyBlocks
            blocks={parsedBlocks}
            lyricsMode={variant === "lyrics"}
          />
        )}
      </div>
    </div>
  );
}
