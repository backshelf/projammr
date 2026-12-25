import {
  createSaveQueue,
  type NoteEdit,
  type SaveState,
} from "@/components/notebook/save-queue";
import {
  createNoteClient,
  getNoteClient,
  saveNoteClient,
} from "@/lib/notes-client";
import type { NoteDetail } from "@workspace/api/api";
import { parseInitialValue } from "@workspace/ui/lib/block-document";

export type NoteBlocks = ReturnType<typeof parseInitialValue>;

/** An existing row, or a blank draft bound to no row yet. */
type WorkSource =
  | { note: NoteDetail; draft?: undefined }
  | { note?: undefined; draft: { trackId?: number } };

/** Who hears about the saves: the open editor, or what it leaves behind. */
export type NoteWorkListener = {
  onSaved: (note: NoteDetail, created: boolean) => void;
  onState: (state: SaveState) => void;
  /** The server's text is newer than the editor's, and none of ours is lost. */
  onTextMoved?: (note: NoteDetail) => void;
};

const BODY_DEBOUNCE_MS = 1500;

let created = 0;

const bodyOf = (blocks: NoteBlocks) => blocks as NonNullable<NoteEdit["body"]>;

/**
 * One note's text and the queue saving it. It outlives the editor that shows
 * it: leaving a note whose edits have not reached the server keeps both here,
 * and opening the note again picks them up where they were. The text is held
 * in memory only, because notes are encrypted at rest and browser storage is
 * not.
 */
export function createNoteWork({
  note,
  draft,
  lyricsMode,
}: WorkSource & { lyricsMode: boolean }) {
  let mode = lyricsMode;
  let read: () => NoteBlocks = () =>
    note ? parseInitialValue(note.body) : [{ type: "paragraph" }];
  let listener: NoteWorkListener | null = null;
  let trackId = draft?.trackId;
  let discarded = false;

  const queue = createSaveQueue(
    note ? { id: note.id, version: note.version, body: note.body } : null,
    { trackId: draft?.trackId, lyricsMode },
    {
      create: createNoteClient,
      save: saveNoteClient,
      load: getNoteClient,
      onSaved: (saved, created) => listener?.onSaved(saved, created),
      onTextMoved: (saved) => listener?.onTextMoved?.(saved),
      onState: (state) => {
        markUnsaved(work, state !== "draft" && state !== "saved");
        listener?.onState(state);
      },
    }
  );

  const work = {
    /** Names this work's toast for as long as it lives. */
    key: `note-work-${++created}`,
    queue,
    get trackId() {
      return trackId;
    },
    get lyricsMode() {
      return mode;
    },
    /** The text as it stands on screen, saved or not. */
    read: () => read(),
    /** Takes a change from the editor, which is read only when it is sent. */
    edit(readBlocks: () => NoteBlocks) {
      read = readBlocks;
      queue.queue({ body: () => bodyOf(readBlocks()) }, BODY_DEBOUNCE_MS);
    },
    /** Switches the mode, with the text as the new mode wants it. */
    setMode(blocks: NoteBlocks, next: boolean, blank: boolean) {
      mode = next;
      read = () => blocks;
      queue.queue(
        blank
          ? { lyricsMode: next }
          : { body: bodyOf(blocks), lyricsMode: next },
        0
      );
      return queue.settle();
    },
    /** Saves the text on screen over `latest`, whatever the queue still held. */
    keepMine(latest: NoteDetail) {
      queue.queue({ body: bodyOf(read()) }, 0);
      return queue.overwrite(latest);
    },
    /** Saves a track's draft to the notebook, the track having other lyrics. */
    createUnlinked() {
      trackId = undefined;
      return queue.createUnlinked();
    },
    /** Forgets every edit that has not been saved. */
    discard() {
      discarded = true;
      queue.cancel();
      markUnsaved(work, false);
    },
    /**
     * Hands the saves to an open editor, and returns what hands them on to
     * the listener `leave` makes when it goes, sending whatever is pending.
     */
    attach(open: NoteWorkListener, leave: () => NoteWorkListener) {
      listener = open;
      open.onState(queue.state);
      return () => {
        listener = null;
        if (discarded) return;
        const away = leave();
        listener = away;
        const blocks = read();
        read = () => blocks;
        queue.freeze();
        // A failure that already happened has no state change left to report.
        away.onState(queue.state);
        void queue.settle();
      };
    },
  };
  return work;
}

export type NoteWork = ReturnType<typeof createNoteWork>;

/** Every note with edits the server has not taken, open or not. */
const unsaved = new Set<NoteWork>();

const warnBeforeUnload = (event: BeforeUnloadEvent) => {
  event.preventDefault();
  event.returnValue = "";
};

/** The connection or the tab came back: send what failed without waiting. */
const retryFailed = () => {
  for (const work of unsaved) {
    if (work.queue.state === "error") void work.queue.settle();
  }
};

function markUnsaved(work: NoteWork, isUnsaved: boolean) {
  const before = unsaved.size;
  if (isUnsaved) unsaved.add(work);
  else unsaved.delete(work);
  if (before === 0 && unsaved.size > 0) {
    window.addEventListener("beforeunload", warnBeforeUnload);
    window.addEventListener("online", retryFailed);
    window.addEventListener("focus", retryFailed);
  } else if (before > 0 && unsaved.size === 0) {
    window.removeEventListener("beforeunload", warnBeforeUnload);
    window.removeEventListener("online", retryFailed);
    window.removeEventListener("focus", retryFailed);
  }
}

/**
 * The unsaved work a note was left with, if any. A draft is only picked up
 * again once its save has failed: until then it is on its way to becoming a
 * note of its own, and New means a blank one.
 */
export function findUnsavedWork({
  note,
  draft,
}: WorkSource): NoteWork | undefined {
  return [...unsaved].find((work) => {
    const { identity, state } = work.queue;
    return note
      ? identity?.id === note.id
      : identity === null &&
          work.trackId === draft.trackId &&
          (state === "error" || state === "conflict");
  });
}
