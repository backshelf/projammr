import type { NewNote, NoteDetail, NotePatch } from "@workspace/api/api";

export type SaveState =
  "draft" | "saved" | "unsaved" | "saving" | "conflict" | "error";

/**
 * The row the queue saves to, null until one exists. `body` is the document
 * the server last answered with, which tells a version that moved for some
 * other reason (a pin, a link) from one whose text changed.
 */
type Identity = { id: number; version: number; body?: unknown } | null;

/** A note edit without the version, which the queue supplies from its identity. */
export type NoteEdit = Omit<NotePatch, "version">;

/** A queued edit whose `body` may be read lazily when the save flushes. */
type QueuedNoteEdit = Omit<NoteEdit, "body"> & {
  body?: NoteEdit["body"] | (() => NonNullable<NoteEdit["body"]>);
};

/**
 * openapi-fetch's raw result, which `lib/notes-client.ts` returns unwrapped so
 * the status of a failure is still readable here.
 */
export type Result<T> = { data?: T; error?: unknown; response: Response };

export type Deps = {
  create: (input: NewNote) => Promise<Result<NoteDetail>>;
  save: (
    id: number,
    version: number,
    patch: NoteEdit
  ) => Promise<Result<NoteDetail>>;
  load: (id: number) => Promise<Result<NoteDetail>>;
  onSaved: (note: NoteDetail, created: boolean) => void;
  /** A save that carried no text landed on a version whose text is new. */
  onTextMoved: (note: NoteDetail) => void;
  onState: (state: SaveState) => void;
};

/** Later edits win, and either side may be absent. */
const merge = (
  base: QueuedNoteEdit | null,
  over: QueuedNoteEdit | null
): QueuedNoteEdit => ({
  ...base,
  ...over,
});

/** What a draft starts as: the track it will be linked to, the mode it opens in. */
export type Draft = { trackId?: number; lyricsMode?: boolean };

/** The first wait before a failed save is sent again; each failure doubles it. */
const RETRY_MS = 5_000;
const MAX_RETRY_MS = 60_000;

type CatchUp = "caught-up" | "conflict" | "unreachable";

/** A failure that may pass by itself, so sending the same edit again is worth it. */
const isTransient = (status: number) =>
  status >= 500 || status === 408 || status === 429;

/**
 * Serialises saves: at most one request in flight, and a change that lands
 * while one is out marks the queue dirty so a second save follows. Until the
 * row exists the first flush is a create carrying whatever has been typed so
 * far — later changes wait behind it, since they need its id — and after it
 * every flush is a patch presenting the version the server last answered
 * with.
 *
 * No edit is ever dropped without `cancel`. A save that fails keeps its edit
 * and is sent again on a growing delay. A version the server refuses as stale
 * is taken up silently when the note's text is still what this queue last
 * saw, or when no text of ours is waiting to replace it (a pin); when both
 * sides changed the text the queue stops in `"conflict"`, still collecting
 * edits but sending none, until `overwrite` or `createUnlinked` says what to
 * do with them.
 */
export function createSaveQueue(initial: Identity, draft: Draft, deps: Deps) {
  let identity = initial;
  let trackId = draft.trackId;
  let dirty: QueuedNoteEdit | null = null;
  let inFlight: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  // The version held has text the editor does not show yet.
  let textMoved = false;
  let cancelled = false;
  let state: SaveState = initial ? "saved" : "draft";

  const set = (next: SaveState) => {
    state = next;
    deps.onState(next);
  };

  const fail = (transient: boolean) => {
    set("error");
    if (!transient) return;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(
      () => void flush(),
      Math.min(RETRY_MS * 2 ** failures, MAX_RETRY_MS)
    );
    failures += 1;
  };

  /** Takes up the newer version, unless both sides changed the text. */
  const catchUp = async (held: NonNullable<Identity>): Promise<CatchUp> => {
    let latest: NoteDetail | undefined;
    try {
      latest = (await deps.load(held.id)).data;
    } catch {
      // Unreachable, which is no answer to whose text stands.
    }
    if (!latest || latest.version <= held.version) {
      return dirty?.body ? "conflict" : "unreachable";
    }
    const moved = JSON.stringify(latest.body) !== JSON.stringify(held.body);
    if (moved && dirty?.body) return "conflict";
    textMoved ||= moved;
    identity = { id: latest.id, version: latest.version, body: latest.body };
    return "caught-up";
  };

  /** Sends one request. Resolves to whether the queue may go on to another. */
  const send = async (raw: QueuedNoteEdit): Promise<boolean> => {
    if (textMoved && raw.body) {
      // Typed onto the old text while the pin was on its way.
      set("conflict");
      return false;
    }
    dirty = null;
    const patch: NoteEdit =
      typeof raw.body === "function"
        ? { ...raw, body: raw.body() }
        : (raw as NoteEdit);
    set("saving");
    let res: Result<NoteDetail>;
    try {
      res = identity
        ? await deps.save(identity.id, identity.version, patch)
        : await deps.create({
            trackId,
            body: patch.body!,
            lyricsMode: patch.lyricsMode ?? draft.lyricsMode,
          });
    } catch {
      if (cancelled) return false;
      dirty = merge(patch, dirty);
      fail(true);
      return false;
    }
    if (cancelled) return false;
    if (res.data) {
      const created = !identity;
      const { id, version, body } = res.data;
      identity = { id, version, body };
      failures = 0;
      deps.onSaved(res.data, created);
      set(dirty ? "unsaved" : "saved");
      if (textMoved && !dirty) {
        textMoved = false;
        deps.onTextMoved(res.data);
      }
      return true;
    }
    dirty = merge(patch, dirty);
    if (res.response.status !== 409) {
      fail(isTransient(res.response.status));
      return false;
    }
    const answer = identity ? await catchUp(identity) : "conflict";
    if (cancelled) return false;
    if (answer === "caught-up") return true;
    if (answer === "conflict") set("conflict");
    else fail(true);
    return false;
  };

  /** What the next request would carry, null when there is nothing to send. */
  const sendable = (): QueuedNoteEdit | null => {
    if (cancelled || !dirty) return null;
    // A draft with nothing typed yet is not a note: only content creates one.
    return identity || dirty.body ? dirty : null;
  };

  const flush = (): Promise<void> => {
    if (state === "conflict") return Promise.resolve();
    if (inFlight) return inFlight;
    if (!sendable()) return Promise.resolve();
    clearTimeout(retryTimer);
    let finished = false;
    // Drains the whole burst, so a caller waiting on this flush is waiting on
    // every change queued behind it, not just its first request.
    const run = (async () => {
      try {
        for (let next = sendable(); next; next = sendable()) {
          if (!(await send(next))) return;
        }
      } finally {
        finished = true;
        inFlight = null;
      }
    })();
    if (!finished) inFlight = run;
    return run;
  };

  const queue = (patch: QueuedNoteEdit, delayMs: number) => {
    if (cancelled) return;
    dirty = merge(dirty, patch);
    // Keep a blank draft in `"draft"` state until content exists to save.
    if (!identity && !dirty.body) return;
    if (state === "conflict") return;
    if (state !== "saving") set("unsaved");
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), delayMs);
  };

  /** Sends whatever is pending now, rather than when the debounce would have. */
  const settle = () => {
    clearTimeout(timer);
    return flush();
  };

  /** Drops any pending debounce or queued edit (e.g. after deleting the note). */
  const cancel = () => {
    cancelled = true;
    clearTimeout(timer);
    clearTimeout(retryTimer);
    dirty = null;
  };

  /** Reads a lazily queued body now, before the editor behind it goes away. */
  const freeze = () => {
    if (typeof dirty?.body === "function") {
      dirty = { ...dirty, body: dirty.body() };
    }
  };

  const leaveConflict = async () => {
    // Asked for from `onState`, the run that met the conflict is still ending.
    await inFlight;
    if (cancelled) return;
    textMoved = false;
    if (state === "conflict") set("unsaved");
    await settle();
  };

  /** Ends a conflict in favour of the queued edit, saved over `latest`. */
  const overwrite = (latest: NoteDetail) => {
    const { id, version, body } = latest;
    identity = { id, version, body };
    return leaveConflict();
  };

  /**
   * Ends a draft's conflict (its track was given lyrics meanwhile) by creating
   * the note linked to no track.
   */
  const createUnlinked = () => {
    trackId = undefined;
    return leaveConflict();
  };

  return {
    queue,
    flush,
    settle,
    cancel,
    freeze,
    overwrite,
    createUnlinked,
    get identity() {
      return identity && { id: identity.id, version: identity.version };
    },
    get state() {
      return state;
    },
  };
}
