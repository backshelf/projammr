"use client";

import "@workspace/ui/styles/doc-prose.css";
import { deleteNote, linkNote, restoreNote, unlinkNote } from "@/actions/notes";
import { useCopyText } from "@/components/copy-text/CopyTextProvider";
import {
  BottomSheet,
  SHEET_ROW,
  SheetCancelRow,
} from "@/components/dock/BottomSheet";
import { ReadOnlyBlocks } from "@/components/editing/ReadOnlyBlocks";
import { AppLink } from "@/components/navigation/AppLink";
import { NOTE_SCOPE, type NoteSurface } from "@/components/commands/notebook";
import { useCommandScope } from "@/components/commands/provider";
import { ExportNoteDialog } from "@/components/notebook/ExportNoteDialog";
import { LinkNoteDialog } from "@/components/notebook/LinkNoteDialog";
import {
  createNoteWork,
  findUnsavedWork,
  type NoteBlocks,
  type NoteWork,
  type NoteWorkListener,
} from "@/components/notebook/note-work";
import { useCurrentProjectId } from "@/components/layout/CurrentProjectProvider";
import { useNotebook } from "@/components/notebook/NotebookShell";
import { NoteConflict } from "@/components/notebook/NoteConflict";
import { NoteVersionsDialog } from "@/components/notebook/NoteVersionsDialog";
import type { Draft, SaveState } from "@/components/notebook/save-queue";
import { restoredNote } from "@/components/trash/note-restore";
import { TRASH_DAYS } from "@/entities/deletion-copy";
import { useDeleteGate } from "@/hooks/use-delete-gate";
import { toastActionResult } from "@/lib/action-toast";
import { useBrand } from "@/lib/brand-context";
import { notifyInvalidated } from "@/lib/mutation";
import { getNoteClient, restoreNoteVersionClient } from "@/lib/notes-client";
import { useFeedbackPolicy } from "@/lib/policies/provider";
import { useSetting } from "@/lib/settings/provider";
import { noteHref, noteIdFromPath, NOTES_HREF, noteTitle } from "@/lib/utils";
import { Check, DotsVertical } from "@backshelf/icons";
import type { NoteDetail } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { blockLines } from "@workspace/media/block-text";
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
import { SegmentedPill } from "@workspace/ui/components/segmented-pill";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { cn } from "@workspace/ui/lib/utils";
import dynamic from "next/dynamic";
import { useOffline } from "next/offline";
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
  /** Lyrics or Plain, on a new note only; the menu holds it from then on. */
  modeSwitch: ReactNode;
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
 * - the server's version is ahead of the one the editor holds.
 *
 * Neither happens under edits that are not saved yet while the address stays
 * put: the save settles which version stands, and asks when it cannot.
 */
export function NoteEditor(props: NoteEditorProps) {
  const pathname = usePathname();
  // The row the session below holds, as it last reported it — the created
  // note's id and the version of its latest save.
  const [held, setHeld] = useState<Identity>(() => identityOf(props.note));
  const [unsaved, setUnsaved] = useState(false);
  // The version taken over the reader's own text after a conflict, until the
  // route hands down one at least as new.
  const [replacement, setReplacement] = useState<NoteDetail | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [seen, setSeen] = useState({ note: props.note, pathname });

  const moved = seen.pathname !== pathname;
  if (moved || (seen.note !== props.note && !unsaved)) {
    setSeen({ note: props.note, pathname });
    // A draft's first save rewrites the address to its new note without a
    // navigation, so the route is still `new` and hands down no note at all:
    // the pathname is the only place that row is named, and reading it as
    // "a different row" would throw away the text that just created it.
    const named = props.note?.id ?? noteIdFromPath(pathname);
    const differentRow = named !== (held?.id ?? null);
    const serverAhead =
      !unsaved &&
      props.note != null &&
      held != null &&
      props.note.version > held.version;
    if (differentRow || serverAhead) {
      setHeld(identityOf(props.note));
      setUnsaved(false);
      setEpoch((current) => current + 1);
    }
    if (
      differentRow ||
      (props.note && replacement && props.note.version >= replacement.version)
    ) {
      setReplacement(null);
    }
  }

  const replace = useCallback((latest: NoteDetail | null) => {
    setReplacement(latest);
    setHeld(identityOf(latest ?? undefined));
    setUnsaved(false);
    setEpoch((current) => current + 1);
  }, []);

  const { surface, layout } = props;
  const source: NoteSource = replacement
    ? { note: replacement }
    : props.note
      ? { note: props.note }
      : { draft: props.draft };

  return (
    <NoteEditorSession
      key={epoch}
      surface={surface}
      layout={layout}
      {...source}
      replaced={replacement !== null}
      onIdentity={setHeld}
      onUnsaved={setUnsaved}
      onReplace={replace}
    />
  );
}

/**
 * What a note left with unsaved edits says once its editor is gone: nothing
 * while the save is on its way, and one toast, with the way back and the text
 * itself, if it fails.
 */
function leftBehind(
  work: NoteWork,
  {
    title,
    open,
    copy,
    onSaved,
  }: {
    title: string;
    open: () => void;
    copy: () => void;
    onSaved: (note: NoteDetail) => void;
  }
): NoteWorkListener {
  let told = false;
  return {
    onSaved: (saved) => {
      onSaved(saved);
      notifyInvalidated("notes");
    },
    onState: (state) => {
      if (state === "saved") toast.dismiss(work.key);
      // A draft whose track was given other lyrics has no page to go back to,
      // so it becomes a note in the notebook, where nothing is replaced.
      if (state === "conflict" && work.queue.identity === null) {
        void work.createUnlinked().then(() => {
          if (work.queue.state !== "saved") return;
          toast.success(
            "This track already had lyrics, so yours are in your notebook",
            { action: { label: "Open", onClick: open } }
          );
        });
        return;
      }
      if (told || (state !== "error" && state !== "conflict")) return;
      told = true;
      toast.error(
        state === "conflict"
          ? `“${title}” was changed somewhere else, so your text isn’t saved`
          : `“${title}” isn’t saved yet`,
        {
          id: work.key,
          description: "Your text is kept while this tab stays open.",
          duration: Infinity,
          action: { label: "Open", onClick: open },
          cancel: { label: "Copy text", onClick: copy },
        }
      );
    },
  };
}

const plainText = (blocks: NoteBlocks) => blockLines(blocks).join("\n");

function NoteEditorSession({
  surface,
  layout,
  note,
  draft,
  replaced,
  onIdentity,
  onUnsaved,
  onReplace,
}: NoteEditorProps & {
  /** Mounted by choosing the other version, from a button that is now gone. */
  replaced: boolean;
  onIdentity: (identity: Identity) => void;
  onUnsaved: (unsaved: boolean) => void;
  /** Starts again from `latest`, or from the props when there is none. */
  onReplace: (latest: NoteDetail | null) => void;
}) {
  const router = useRouter();
  const [openedAt] = useState(usePathname());
  const notebook = useNotebook();
  const currentProjectId = useCurrentProjectId();
  const { resolvedTheme } = useTheme();
  const newNoteMode = useSetting("editor.newNoteMode");
  const copyText = useCopyText();
  const brand = useBrand();
  const offline = useOffline();
  const { undoWindowMs } = useFeedbackPolicy();

  // The text and its saves live outside this component, so a note left before
  // the server took its edits opens again with them.
  const [{ work, resumed }] = useState(() => {
    const source = note ? { note } : { draft: draft ?? {} };
    const left = findUnsavedWork(source);
    return {
      resumed: left !== undefined,
      work:
        left ??
        createNoteWork({
          ...source,
          lyricsMode: note
            ? note.lyricsMode
            : (draft?.lyricsMode ?? newNoteMode === "lyrics"),
        }),
    };
  });
  const { queue } = work;
  // What the editor mounts with. A mounted editor never re-reads this, so it
  // changes only when the mode switch remounts it — and then it has to be the
  // text as typed, or the switch would discard everything since the load.
  const [mount, setMount] = useState<{
    variant: EditorVariant;
    value: string;
    focus: boolean;
  }>(() => ({
    variant: work.lyricsMode ? "lyrics" : "plain",
    value: JSON.stringify(work.read()),
    // A new note is for typing into. A track's draft is focused by the
    // section that reveals it.
    focus: replaced || (surface === "notebook" && !note),
  }));
  const [state, setState] = useState<SaveState>(queue.state);
  const [conflictNotice, setConflictNotice] = useState<HTMLDivElement | null>(
    null
  );
  const [linking, setLinking] = useState(false);
  const [showingVersions, setShowingVersions] = useState(false);
  const [exporting, setExporting] = useState<NoteBlocks | null>(null);
  const [confirmingUnlink, setConfirmingUnlink] = useState(false);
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
    if (saved.title !== latestConfirmedRow.current?.title) {
      notifyInvalidated("notes");
    }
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

  const title = noteTitle(row?.title ?? "");
  const away = useLatestRef((): NoteWorkListener =>
    leftBehind(work, {
      title,
      // A track's lyrics are read on its page; anything else in the notebook.
      open: () =>
        router.push(
          queue.identity && (surface === "notebook" || !work.trackId)
            ? noteHref(queue.identity.id)
            : openedAt
        ),
      copy: () => void copyText(plainText(work.read()), { success: "Copied" }),
      onSaved: (saved) => notebook?.upsert(saved),
    })
  );
  // Going away hands the saves on rather than awaiting them: blocking the
  // navigation on the round trip would show as a stall.
  useEffect(() => {
    toast.dismiss(work.key);
    const detach = work.attach(
      {
        onSaved: (saved, created) => onSaved.current(saved, created),
        onState: (next) => {
          setState(next);
          onUnsaved(next !== "draft" && next !== "saved");
        },
        onTextMoved: onReplace,
      },
      () => away.current()
    );
    return detach;
  }, [work, away, onSaved, onUnsaved, onReplace]);

  // The route names the tab once, before the first line that titles the note
  // is written.
  useEffect(() => {
    if (surface === "notebook") document.title = `${title} · ${brand.name}`;
  }, [surface, title, brand.name]);

  const rights = row?.can ?? DRAFT_RIGHTS;
  const canEdit = rights.write;
  const revealed = useSectionRevealed();
  // Mount BlockNote eagerly on the dedicated notebook surface or when an empty
  // track lyrics section was just revealed from the add line; keep resting
  // track pages and read-only viewers on lightweight static blocks.
  const [editing, setEditing] = useState(
    () => canEdit && (surface === "notebook" || revealed || resumed)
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
    let blocks = work.read();
    if (next) {
      blocks = splitSoftBreaks(blocks);
    }
    // The remount below must not race a save still carrying the old mode. A
    // draft with nothing typed yet stays a draft: the mode is remembered for
    // the create, not written as an empty note.
    await work.setMode(
      blocks,
      next,
      !queue.identity && isBlankDocument(blocks)
    );
    setMount({
      variant: next ? "lyrics" : "plain",
      value: JSON.stringify(blocks),
      focus: true,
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

  const copyBlocks = (blocks: NoteBlocks) =>
    void copyText(plainText(blocks), { success: "Copied" });
  const copy = () => copyBlocks(work.read());

  /** The version the server holds, or null once its absence has been said. */
  const loadOther = async (id: number): Promise<NoteDetail | null> => {
    const latest = await getNoteClient(id)
      .then((res) => res.data)
      .catch(() => undefined);
    if (latest) return latest;
    toast.error("Couldn’t load the other version. Your text is still here.");
    return null;
  };

  const keepMine = async () => {
    const id = queue.identity?.id;
    if (id === undefined) {
      await work.createUnlinked();
      if (queue.state === "saved") toast.success("Saved to your notebook");
      return;
    }
    const other = await loadOther(id);
    if (!other) return;
    await work.keepMine(other);
    if (queue.state !== "saved") return;
    toast.success("Kept your version", {
      duration: undoWindowMs,
      action: {
        label: "Copy the other",
        onClick: () => copyBlocks(other.body),
      },
    });
  };

  const takeOther = async () => {
    const mine = work.read();
    const id = queue.identity?.id;
    const other = id === undefined ? null : await loadOther(id);
    if (id !== undefined && !other) return;
    work.discard();
    if (other) notebook?.upsert(other);
    onReplace(other);
    // The track's own lyrics: only the route knows which note they are.
    if (!other) startTransition(() => router.refresh());
    toast.success("Switched to the other version", {
      duration: undoWindowMs,
      action: { label: "Copy mine", onClick: () => copyBlocks(mine) },
    });
  };

  const restoreVersion = async (versionId: number) => {
    // What is on screen is saved first, so the restore keeps it too.
    await queue.settle();
    const held = queue.identity;
    if (!held || queue.state !== "saved") {
      toast.error("Your latest changes aren’t saved, so nothing was restored");
      return;
    }
    const res = await restoreNoteVersionClient(
      held.id,
      versionId,
      held.version
    ).catch(() => undefined);
    const moved = res?.response.status === 409;
    const next = moved ? await loadOther(held.id) : res?.data;
    if (!next) {
      if (!moved) toast.error("Couldn’t restore that version");
      return;
    }
    work.discard();
    notebook?.upsert(next);
    notifyInvalidated("notes");
    onReplace(next);
    startTransition(() => router.refresh());
    if (moved) {
      toast.error("This note changed elsewhere, so nothing was restored");
    } else {
      toast.success("Restored. What it replaced is in Earlier versions.");
    }
  };

  // The menu's own conditions: a note links to a track only while it is
  // saved, the author's and not linked already.
  const canCopy = noteId !== null || state !== "draft";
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

  // Someone else's lyrics go back to a notebook the reader cannot open, and
  // with no author left there is no notebook for them to go back to.
  const author = row?.author;
  const unlinkWarning =
    author === null
      ? {
          title: "Delete these lyrics?",
          description: `The person who wrote them has left, so there is no notebook to put them back in. They go to your recently deleted notes, where you can restore them for ${TRASH_DAYS} days.`,
          confirmLabel: "Delete lyrics",
          destructive: false,
          done: "Lyrics deleted",
        }
      : !rights.delete
        ? {
            title: `Unlink ${author?.name ?? "someone else"}’s lyrics?`,
            description:
              "They go back to their writer’s own notebook. You won’t be able to read them or link them again.",
            confirmLabel: "Unlink",
            destructive: true,
            done: "Unlinked. The lyrics are back in their writer’s notebook.",
          }
        : null;

  const unlink = async () => {
    if (!noteId) return;
    await queue.settle();
    if (queue.state !== "saved") {
      toast.error("Your latest changes aren’t saved, so nothing was unlinked");
      return;
    }
    const trackId = row?.track?.id;
    const result = await unlinkNote(noteId);
    if (isActionError(result)) {
      toast.error(result.error);
      return;
    }
    toastActionResult(
      {
        ok: true,
        message:
          unlinkWarning?.done ?? "Unlinked. It’s still in your notebook.",
        undo:
          author === null
            ? async () =>
                restoredNote(
                  noteTitle(row?.title ?? ""),
                  await restoreNote(noteId)
                )
            : unlinkWarning || trackId === undefined
              ? undefined
              : async () => {
                  const linked = await linkNote(noteId, trackId);
                  return isActionError(linked)
                    ? { ok: false, message: linked.error }
                    : { ok: true, message: "Linked again" };
                },
      },
      undoWindowMs
    );
  };
  const requestUnlink = () => {
    if (unlinkWarning) setConfirmingUnlink(true);
    else void unlink();
  };

  const remove = async () => {
    if (!noteId) return;
    const result = await deleteNote(noteId);
    if (isActionError(result)) {
      toast.error(result.error);
      return;
    }
    work.discard();
    notebook?.remove(noteId);
    if (surface === "notebook") router.push(NOTES_HREF);
    router.refresh();
    const title = noteTitle(row?.title ?? "");
    toastActionResult(
      {
        ok: true,
        message: `Deleted “${title}”`,
        undo: async () => restoredNote(title, await restoreNote(noteId)),
      },
      undoWindowMs
    );
  };
  const deletion = useDeleteGate("note", remove);

  const status = (
    <SaveStateLabel
      state={state}
      offline={offline}
      onResolve={() => {
        conflictNotice?.scrollIntoView({ block: "center" });
        conflictNotice?.querySelector("button")?.focus({ preventScroll: true });
      }}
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
          disabled={!canCopy}
          onClick={() => runSheetAction(copy)}
          className={cn(
            SHEET_ROW,
            "disabled:pointer-events-none disabled:opacity-40"
          )}
        >
          Copy as plain text
        </button>
        <button
          type={"button"}
          disabled={!canCopy}
          onClick={() => runSheetAction(() => setExporting(work.read()))}
          className={cn(
            SHEET_ROW,
            "disabled:pointer-events-none disabled:opacity-40"
          )}
        >
          Export or print…
        </button>
        <button
          type={"button"}
          disabled={!noteId || !rights.write}
          onClick={() => runSheetAction(() => setShowingVersions(true))}
          className={cn(
            SHEET_ROW,
            "disabled:pointer-events-none disabled:opacity-40"
          )}
        >
          Earlier versions
        </button>
      </div>
      <div className={"border-t border-rule"}>
        {rights.unlink ? (
          <button
            type={"button"}
            onClick={() => runSheetAction(requestUnlink)}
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
            Use as a track’s lyrics…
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
        <DropdownMenuItem disabled={!canCopy} onSelect={copy}>
          Copy as plain text
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!canCopy}
          onSelect={() => setExporting(work.read())}
        >
          Export or print…
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!noteId || !rights.write}
          onSelect={() => setShowingVersions(true)}
        >
          Earlier versions
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {rights.unlink ? (
          <DropdownMenuItem onSelect={requestUnlink}>
            Unlink from track
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            disabled={!canLink}
            onSelect={() => keys.current.link()}
          >
            Use as a track’s lyrics…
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

  const modeSwitch =
    surface === "notebook" && !note && rights.write ? (
      <SegmentedPill
        aria-label={"Note type"}
        options={[
          { value: "lyrics", label: "Lyrics" },
          { value: "plain", label: "Plain" },
        ]}
        value={mount.variant === "lyrics" ? "lyrics" : "plain"}
        onValueChange={(next) => void setMode(next === "lyrics")}
      />
    ) : null;

  const surfaceBox = (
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
          onDocumentDirty={work.edit}
          autoFocus={mount.focus}
          editable={rights.write}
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
      {layout({
        status,
        menu,
        editAction,
        editing: isEditing,
        modeSwitch,
        editor: (
          <>
            {state === "conflict" && (
              <NoteConflict
                ref={setConflictNotice}
                taken={noteId === null}
                onKeepMine={keepMine}
                onUseOther={takeOther}
                onCopy={copy}
              />
            )}
            {surfaceBox}
          </>
        ),
      })}
      {exporting && (
        <ExportNoteDialog
          open
          onOpenChange={(open) => {
            if (!open) setExporting(null);
          }}
          title={title}
          blocks={exporting}
          lyricsMode={lyricsMode}
        />
      )}
      {showingVersions && noteId && (
        <NoteVersionsDialog
          noteId={noteId}
          onClose={() => setShowingVersions(false)}
          onRestore={restoreVersion}
        />
      )}
      {unlinkWarning && (
        <ConfirmDeleteDialog
          open={confirmingUnlink}
          onOpenChange={setConfirmingUnlink}
          title={unlinkWarning.title}
          description={unlinkWarning.description}
          confirmLabel={unlinkWarning.confirmLabel}
          destructive={unlinkWarning.destructive}
          onConfirm={unlink}
        />
      )}
      {noteId && (
        <LinkNoteDialog
          open={linking}
          onOpenChange={setLinking}
          noteId={noteId}
          currentProjectId={currentProjectId}
        />
      )}
      <ConfirmDeleteDialog
        {...deletion.dialog}
        title={`Delete "${row?.title || "this note"}"?`}
        description={`It goes to your recently deleted notes, where you can restore it for ${TRASH_DAYS} days.${row?.track ? ` ${row.track.title} has no lyrics until then.` : ""}`}
        destructive={false}
      />
    </>
  );
}

const STATE_LABELS: Record<SaveState, string> = {
  draft: "New note",
  saved: "Saved",
  unsaved: "Unsaved",
  saving: "Saving…",
  conflict: "Not saved",
  error: "Couldn’t save",
};

function SaveStateLabel({
  state,
  offline,
  onResolve,
  onRetry,
}: {
  state: SaveState;
  offline: boolean;
  /** Brings the choice between the two versions into view. */
  onResolve: () => void;
  onRetry: () => void;
}) {
  // Being offline is not a fault: the edit is sent as soon as it can be.
  const waiting = state === "error" && offline;
  const failed = state === "conflict" || (state === "error" && !waiting);

  return (
    <span
      className={"flex items-center gap-1.5 text-micro"}
      aria-live={"polite"}
    >
      <span className={failed ? "text-danger" : "text-ink-soft"}>
        {waiting ? "Offline. Will save when you’re back." : STATE_LABELS[state]}
      </span>
      {state === "conflict" && (
        <Button
          variant={"ghost"}
          size={"xs"}
          className={"coarse:min-h-11"}
          onClick={onResolve}
        >
          Choose a version
        </Button>
      )}
      {failed && state === "error" && (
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
