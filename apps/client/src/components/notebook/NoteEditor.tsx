"use client";

import "@workspace/ui/styles/doc-prose.css";
import { deleteNote, unlinkNote } from "@/actions/notes";
import {
  BottomSheet,
  SHEET_ROW,
  SheetCancelRow,
} from "@/components/dock/BottomSheet";
import { ReadOnlyBlocks } from "@/components/editing/ReadOnlyBlocks";
import { AppLink } from "@/components/navigation/AppLink";
import { NOTE_SCOPE, type NoteSurface } from "@/components/commands/notebook";
import { useCommandScope } from "@/components/commands/provider";
import { copyNoteText } from "@/components/notebook/copy-note-text";
import { LinkNoteDialog } from "@/components/notebook/LinkNoteDialog";
import { useNotebook } from "@/components/notebook/NotebookShell";
import {
  createSaveQueue,
  type Draft,
  type NoteEdit,
  type SaveState,
} from "@/components/notebook/save-queue";
import { useDeleteGate } from "@/hooks/use-delete-gate";
import { createNoteClient, saveNoteClient } from "@/lib/notes-client";
import { useSetting } from "@/lib/settings/provider";
import { noteHref, noteIdFromPath, NOTES_HREF } from "@/lib/utils";
import { Check, DotsVertical } from "@backshelf/icons";
import type { NoteDetail } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import type {
  BlockEditorProps,
  EditorVariant,
} from "@workspace/ui/components/block-editor";
import { splitSoftBreaks } from "@workspace/ui/components/block-editor/lyrics/normalise";
import {
  isBlankDocument,
  parseInitialValue,
} from "@workspace/ui/lib/block-document";
import { Button } from "@workspace/ui/components/button";
import { useSectionRevealed } from "@workspace/ui/components/layout/empty-section";
import { REVEAL_FOCUS } from "@workspace/ui/lib/reveal-focus";
import { ConfirmDeleteDialog } from "@workspace/ui/components/confirm-delete-dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { IconButton } from "@workspace/ui/components/icon-button";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { cn } from "@workspace/ui/lib/utils";
import dynamic from "next/dynamic";
import { useTheme } from "@/components/theme/AppThemeProvider";
import { usePathname, useRouter } from "next/navigation";
import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { toast } from "sonner";

const BlockNoteEditor: ComponentType<BlockEditorProps> = dynamic(
  () =>
    import("@workspace/ui/components/block-editor").then(
      (next) => next.BlockEditor
    ),
  { ssr: false }
);

const EMPTY_DOCUMENT = JSON.stringify([{ type: "paragraph" }]);

/** Every right a draft has: it is the caller's, and there is nothing to act on. */
const DRAFT_RIGHTS = { write: true, unlink: false, delete: false };

type Surface = "notebook" | "track";

/** What an empty editor invites, which is whatever the surface is for. */
const PLACEHOLDER: Record<Surface, string> = {
  notebook: "Write something…",
  track: "Write lyrics…",
};

const ARIA_LABEL: Record<Surface, string> = {
  notebook: "Note editor",
  track: "Lyrics editor",
};

/** The pieces a surface lays out around the note: where they go is its call. */
type NoteEditorParts = {
  /** The save state, as a line of text. */
  status: ReactNode;
  /** The `⋯` menu holding every action the note allows. */
  menu: ReactNode;
  /** Explicit Edit button when the surface is resting in static read mode. */
  editAction: ReactNode;
  /** True once BlockNoteEditor is active for this session. */
  editing: boolean;
  /** The editing surface itself. */
  editor: ReactNode;
};

/** An existing row, or a blank draft bound to no row yet. */
export type NoteSource =
  { note: NoteDetail; draft?: never } | { note?: never; draft: Draft };

export type NoteEditorProps = {
  surface: Surface;
  layout: (parts: NoteEditorParts) => ReactNode;
} & NoteSource;

type Identity = { id: number; version: number } | null;

const identityOf = (note: NoteDetail | undefined): Identity =>
  note ? { id: note.id, version: note.version } : null;

/**
 * One note, open for editing — the notebook's right pane and, on a track page,
 * that track's lyrics. The row's identity (null until the first save creates
 * it), the document, the save queue and the mode all live in the inner
 * component; this wrapper decides when that state has to be thrown away and
 * started again from the props, which a route refresh cannot do on its own:
 *
 * - the address names a different row (another note picked, a link made or
 *   removed under a track, a delete, or the notebook's New link pressed);
 * - the server's version is ahead of the one the editor holds, which is what
 *   "Reload" after a conflict needs to see.
 */
export function NoteEditor(props: NoteEditorProps) {
  const pathname = usePathname();
  // The row the session below holds, as it last reported it — the created
  // note's id and the version of its latest save.
  const [held, setHeld] = useState<Identity>(() => identityOf(props.note));
  const [epoch, setEpoch] = useState(0);
  const [seen, setSeen] = useState({ note: props.note, pathname });

  if (seen.note !== props.note || seen.pathname !== pathname) {
    setSeen({ note: props.note, pathname });
    // A draft's first save rewrites the address to its new note without a
    // navigation, so the route is still `new` and hands down no note at all:
    // the pathname is the only place that row is named, and reading it as
    // "a different row" would throw away the text that just created it.
    const named = props.note?.id ?? noteIdFromPath(pathname);
    const differentRow = named !== (held?.id ?? null);
    const serverAhead =
      props.note != null && held != null && props.note.version > held.version;
    if (differentRow || serverAhead) {
      setHeld(identityOf(props.note));
      setEpoch((current) => current + 1);
    }
  }

  return <NoteEditorSession key={epoch} {...props} onIdentity={setHeld} />;
}

function NoteEditorSession({
  surface,
  layout,
  note,
  draft,
  onIdentity,
}: NoteEditorProps & { onIdentity: (identity: Identity) => void }) {
  const router = useRouter();
  const notebook = useNotebook();
  const { resolvedTheme } = useTheme();
  const newNoteMode = useSetting("editor.newNoteMode");

  const [initialDocument] = useState(() =>
    note ? JSON.stringify(note.body) : EMPTY_DOCUMENT
  );
  // Lazy reader for the current block array. Nothing renders it: the editor
  // owns its document from the moment it mounts, so reading blocks only when a
  // save flushes or the mode switches avoids serializing on every keystroke.
  const readBlocksRef = useRef<() => ReturnType<typeof parseInitialValue>>(
    () => (note ? parseInitialValue(note.body) : [{ type: "paragraph" }])
  );
  // What the editor mounts with. A mounted editor never re-reads this, so it
  // changes only when the mode switch remounts it — and then it has to be the
  // text as typed, or the switch would discard everything since the load.
  const [mount, setMount] = useState<{ variant: EditorVariant; value: string }>(
    () => ({
      variant: (
        note ? note.lyricsMode : (draft?.lyricsMode ?? newNoteMode === "lyrics")
      )
        ? "lyrics"
        : "plain",
      value: initialDocument,
    })
  );
  const [state, setState] = useState<SaveState>(note ? "saved" : "draft");
  const [linking, setLinking] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const isMobile = useIsMobile();
  // The row as the server last described it — null while this is still a
  // draft. The menu reads its rights, its pin and its title from here, so a
  // draft's first save turns the actions on without a navigation, and a
  // refresh after a link or unlink brings the new rights in.
  const [row, setRow] = useState<NoteDetail | null>(note ?? null);
  const [confirmedRow, setConfirmedRow] = useState<NoteDetail | null>(
    note ?? null
  );
  const latestConfirmedRow = useLatestRef(confirmedRow);
  const pinSeqRef = useRef(0);
  const [seenNote, setSeenNote] = useState(note);
  if (note !== seenNote) {
    setSeenNote(note);
    if (note) {
      setRow(note);
      setConfirmedRow(note);
    }
  }

  // The queue outlives the render that built it, so its callbacks read the
  // current ones through a ref rather than the ones captured at mount.
  const onSaved = useLatestRef((saved: NoteDetail, created: boolean) => {
    onIdentity({ id: saved.id, version: saved.version });
    setConfirmedRow(saved);
    setRow(saved);
    notebook?.upsert(saved);
    if (!created) return;
    if (surface === "notebook") {
      // Not a router navigation: Next syncs `usePathname` with the History
      // API without re-rendering the route, so the editor keeps its focus and
      // caret while the address bar becomes the saved note's own URL.
      window.history.replaceState(null, "", noteHref(saved.id));
    } else {
      // The track page reads the link from the server, so it has to re-read.
      router.refresh();
    }
  });

  const [queue] = useState(() =>
    createSaveQueue(
      identityOf(note),
      { ...draft, lyricsMode: mount.variant === "lyrics" },
      {
        create: createNoteClient,
        save: saveNoteClient,
        onSaved: (saved, created) => onSaved.current(saved, created),
        onState: setState,
      }
    )
  );

  // Bound once: going away is the only thing that runs this, and the pending
  // save is not awaited — blocking the navigation on the round trip would
  // show as a stall.
  useEffect(() => {
    return () => void queue.settle();
  }, [queue]);

  // Warn before closing or reloading the tab while edits have not been saved.
  const hasUnsavedWork =
    state === "unsaved" || state === "saving" || state === "error";
  useEffect(() => {
    if (!hasUnsavedWork) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasUnsavedWork]);

  const rights = row?.can ?? DRAFT_RIGHTS;
  const canEdit = rights.write;
  const revealed = useSectionRevealed();
  // Mount BlockNote eagerly on the dedicated notebook surface or when an empty
  // track lyrics section was just revealed from the add line; keep resting
  // track pages and read-only viewers on lightweight static blocks.
  const [editing, setEditing] = useState(
    () => canEdit && (surface === "notebook" || revealed)
  );
  const isEditing = editing && canEdit;
  const enterEdit = useCallback(() => {
    if (canEdit) setEditing(true);
  }, [canEdit]);

  // Pinning and linking are the author's alone, as deleting is.
  const isAuthor = rights.delete;
  const noteId = queue.identity?.id ?? null;
  const lyricsMode = mount.variant === "lyrics";
  const staticBlocks = useMemo(
    () => (isEditing ? null : parseInitialValue(mount.value)),
    [isEditing, mount.value]
  );
  const isEmpty = useMemo(
    () => (staticBlocks ? isBlankDocument(staticBlocks) : false),
    [staticBlocks]
  );

  async function setMode(next: boolean) {
    let blocks = readBlocksRef.current();
    if (next) {
      blocks = splitSoftBreaks(blocks);
    }
    readBlocksRef.current = () => blocks;
    // A draft with nothing typed yet stays a draft: the mode is remembered
    // for the create, not written as an empty note.
    const blank = !queue.identity && isBlankDocument(blocks);
    queue.queue(
      blank
        ? { lyricsMode: next }
        : {
            body: blocks as NonNullable<NoteEdit["body"]>,
            lyricsMode: next,
          },
      0
    );
    // The remount below must not race a save still carrying the old mode.
    await queue.settle();
    setMount({
      variant: next ? "lyrics" : "plain",
      value: JSON.stringify(blocks),
    });
  }

  const pin = async () => {
    if (!noteId || !row) return;
    const seq = ++pinSeqRef.current;
    const current = row;
    const nextPinned = !current.pinned;
    const optimistic: NoteDetail = { ...current, pinned: nextPinned };
    setRow(optimistic);
    notebook?.upsert(optimistic);
    queue.queue({ pinned: nextPinned }, 0);
    await queue.settle();
    if (seq !== pinSeqRef.current) return;
    if (queue.state === "error" || queue.state === "conflict") {
      const fallback = latestConfirmedRow.current ?? current;
      setRow(fallback);
      notebook?.upsert(fallback);
      toast.error(
        queue.state === "conflict"
          ? "This note changed elsewhere"
          : nextPinned
            ? "Couldn’t pin note"
            : "Couldn’t unpin note"
      );
      return;
    }
    startTransition(() => {
      router.refresh();
    });
  };

  const copy = () => {
    if (!noteId) return;
    void copyNoteText(noteId)
      .then(() => toast.success("Copied"))
      .catch(() => toast.error("Couldn't copy note"));
  };

  // The menu's own conditions: a note links to a track only while it is
  // saved, the author's and not linked already.
  const canCopy = noteId !== null;
  const canLink = noteId !== null && isAuthor && !rights.unlink;
  const keys = useLatestRef({ copy, link: () => setLinking(true) });
  const noteSurface = useMemo<NoteSurface>(
    () => ({
      copy: canCopy ? () => keys.current.copy() : null,
      link: canLink ? () => keys.current.link() : null,
    }),
    [keys, canCopy, canLink]
  );
  useCommandScope(NOTE_SCOPE, noteSurface, surface === "notebook");

  const unlink = async () => {
    if (!noteId) return;
    const result = await unlinkNote(noteId);
    if (isActionError(result)) {
      toast.error(result.error);
      return;
    }
  };

  const remove = async () => {
    if (!noteId) return;
    const result = await deleteNote(noteId);
    if (isActionError(result)) {
      toast.error(result.error);
      return;
    }
    queue.cancel();
    notebook?.remove(noteId);
    if (surface === "notebook") router.push(NOTES_HREF);
    router.refresh();
  };
  const deletion = useDeleteGate("note", remove);

  const status = (
    <SaveStateLabel
      state={state}
      onReload={() => router.refresh()}
      onRetry={() => void queue.settle()}
    />
  );

  const runSheetAction = (action: () => void) => {
    setSheetOpen(false);
    action();
  };

  const menuTrigger = (
    <IconButton aria-label={"Note actions"}>
      <DotsVertical />
    </IconButton>
  );

  const menu = isMobile ? (
    <BottomSheet
      title={"Note actions"}
      open={sheetOpen}
      onOpenChange={setSheetOpen}
      trigger={menuTrigger}
    >
      <button
        type={"button"}
        aria-pressed={lyricsMode}
        disabled={!rights.write}
        onClick={() => runSheetAction(() => void setMode(!lyricsMode))}
        className={cn(
          SHEET_ROW,
          "justify-between disabled:pointer-events-none disabled:opacity-40"
        )}
      >
        <span>Lyrics mode</span>
        {lyricsMode && <Check className={"size-4 text-art"} aria-hidden />}
      </button>
      <div className={"border-t border-rule"}>
        <button
          type={"button"}
          disabled={!noteId || !isAuthor}
          onClick={() => runSheetAction(() => void pin())}
          className={cn(
            SHEET_ROW,
            "disabled:pointer-events-none disabled:opacity-40"
          )}
        >
          {row?.pinned ? "Unpin" : "Pin"}
        </button>
        <button
          type={"button"}
          disabled={!noteId}
          onClick={() => runSheetAction(copy)}
          className={cn(
            SHEET_ROW,
            "disabled:pointer-events-none disabled:opacity-40"
          )}
        >
          Copy as plain text
        </button>
      </div>
      <div className={"border-t border-rule"}>
        {rights.unlink ? (
          <button
            type={"button"}
            onClick={() => runSheetAction(() => void unlink())}
            className={SHEET_ROW}
          >
            Unlink from track
          </button>
        ) : (
          <button
            type={"button"}
            disabled={!canLink}
            onClick={() => runSheetAction(() => keys.current.link())}
            className={cn(
              SHEET_ROW,
              "disabled:pointer-events-none disabled:opacity-40"
            )}
          >
            Link to track
          </button>
        )}
        {surface === "track" && noteId && (
          <AppLink
            href={noteHref(noteId)}
            onClick={() => setSheetOpen(false)}
            className={SHEET_ROW}
          >
            Open in Notebook
          </AppLink>
        )}
      </div>
      <div className={"border-t border-rule"}>
        <button
          type={"button"}
          disabled={!noteId || !isAuthor}
          onClick={() => runSheetAction(() => deletion.request())}
          className={cn(
            SHEET_ROW,
            "text-danger disabled:pointer-events-none disabled:opacity-40"
          )}
        >
          Delete
        </button>
      </div>
      <SheetCancelRow />
    </BottomSheet>
  ) : (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{menuTrigger}</DropdownMenuTrigger>
      <DropdownMenuContent align={"end"}>
        <DropdownMenuCheckboxItem
          checked={lyricsMode}
          disabled={!rights.write}
          onSelect={() => void setMode(!lyricsMode)}
        >
          Lyrics mode
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={!noteId || !isAuthor}
          onSelect={() => void pin()}
        >
          {row?.pinned ? "Unpin" : "Pin"}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!noteId} onSelect={copy}>
          Copy as plain text
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {rights.unlink ? (
          <DropdownMenuItem onSelect={() => void unlink()}>
            Unlink from track
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            disabled={!canLink}
            onSelect={() => keys.current.link()}
          >
            Link to track
          </DropdownMenuItem>
        )}
        {surface === "track" && noteId && (
          <DropdownMenuItem asChild>
            <AppLink href={noteHref(noteId)}>Open in Notebook</AppLink>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant={"destructive"}
          disabled={!noteId || !isAuthor}
          onSelect={() => deletion.request()}
        >
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const editAction =
    canEdit && !isEditing ? (
      <button
        type="button"
        onClick={enterEdit}
        className="cursor-pointer rounded-sm text-micro text-ink-soft transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-art focus-visible:outline-hidden coarse:min-h-11 coarse:px-2"
      >
        Edit
      </button>
    ) : null;

  const editor = (
    // No explicit width: `.doc-surface` bleeds into the gutter with a
    // negative inline margin, and a 100% width would pin its right edge.
    <div
      className={cn(
        "doc min-h-40 flex-1",
        canEdit && "doc-surface",
        canEdit && !isEditing && "cursor-text"
      )}
      data-variant={mount.variant}
      {...REVEAL_FOCUS}
      onClick={
        canEdit && !isEditing
          ? (event) => {
              if ((event.target as HTMLElement).closest("a, button")) return;
              enterEdit();
            }
          : undefined
      }
    >
      {isEditing ? (
        <BlockNoteEditor
          key={mount.variant}
          variant={mount.variant}
          value={mount.value}
          onDocumentDirty={(readBlocks) => {
            readBlocksRef.current = readBlocks;
            queue.queue(
              { body: () => readBlocks() as NonNullable<NoteEdit["body"]> },
              1500
            );
          }}
          editable={rights.write && state !== "conflict"}
          theme={resolvedTheme === "dark" ? "dark" : "light"}
          placeholder={rights.write ? PLACEHOLDER[surface] : " "}
          ariaLabel={ARIA_LABEL[surface]}
        />
      ) : isEmpty ? (
        canEdit ? (
          <button
            type="button"
            onClick={enterEdit}
            className="w-full cursor-text rounded-sm text-left text-body text-ink-faint italic focus-visible:ring-2 focus-visible:ring-art focus-visible:outline-hidden"
          >
            {PLACEHOLDER[surface]}
          </button>
        ) : null
      ) : (
        <ReadOnlyBlocks blocks={staticBlocks!} lyricsMode={lyricsMode} />
      )}
    </div>
  );

  return (
    <>
      {layout({ status, menu, editAction, editing: isEditing, editor })}
      {noteId && (
        <LinkNoteDialog
          open={linking}
          onOpenChange={setLinking}
          noteId={noteId}
        />
      )}
      <ConfirmDeleteDialog
        {...deletion.dialog}
        title={`Delete "${row?.title || "this note"}"?`}
      />
    </>
  );
}

const STATE_LABELS: Record<SaveState, string> = {
  draft: "New note",
  saved: "Saved",
  unsaved: "Unsaved",
  saving: "Saving…",
  conflict: "This note changed elsewhere",
  error: "Couldn’t save",
};

function SaveStateLabel({
  state,
  onReload,
  onRetry,
}: {
  state: SaveState;
  onReload: () => void;
  onRetry: () => void;
}) {
  const failed = state === "conflict" || state === "error";

  return (
    <span
      className={"flex items-center gap-1.5 text-micro"}
      aria-live={"polite"}
    >
      <span className={failed ? "text-danger" : "text-ink-soft"}>
        {STATE_LABELS[state]}
      </span>
      {state === "conflict" && (
        <Button
          variant={"ghost"}
          size={"xs"}
          className={"coarse:min-h-11"}
          onClick={onReload}
        >
          Reload
        </Button>
      )}
      {state === "error" && (
        <Button
          variant={"ghost"}
          size={"xs"}
          className={"coarse:min-h-11"}
          onClick={onRetry}
        >
          Retry
        </Button>
      )}
    </span>
  );
}
