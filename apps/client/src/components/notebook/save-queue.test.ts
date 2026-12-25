import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  jest,
} from "bun:test";
import type { NoteDetail } from "@workspace/api/api";
import { advanceTimersByTimeAsync } from "@workspace/test/timers";
import { createSaveQueue, type Deps, type Result } from "./save-queue";

const body = (text: string) => [
  { type: "paragraph", content: [{ type: "text", text }] },
];

const note = (id: number, version: number, blocks?: unknown) =>
  ({ id, version, body: blocks }) as NoteDetail;

const ok = (detail: NoteDetail): Result<NoteDetail> => ({
  data: detail,
  response: new Response(null, { status: 200 }),
});

const failed = (status: number): Result<NoteDetail> => ({
  error: { error: "nope" },
  response: new Response(null, { status }),
});

/** A promise whose resolution the test drives, standing in for a request. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function makeDeps() {
  return {
    create: mock<Deps["create"]>(),
    save: mock<Deps["save"]>(),
    load: mock<Deps["load"]>(),
    onSaved: mock<Deps["onSaved"]>(),
    onTextMoved: mock<Deps["onTextMoved"]>(),
    onState: mock<Deps["onState"]>(),
  };
}

describe("createSaveQueue", () => {
  // The debounce timer is never what a test is exercising — every case drives
  // the queue through `flush` directly — so freezing time keeps a queued
  // change from firing a second, unasked-for save mid-assertion.
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("creates the note on a draft's first flush, carrying the draft's track", async () => {
    const deps = makeDeps();
    deps.create.mockResolvedValue(ok(note(5, 1)));
    const queue = createSaveQueue(null, { trackId: 7 }, deps);

    queue.queue({ body: body("verse") }, 0);
    await queue.flush();

    expect(deps.create).toHaveBeenCalledWith({
      trackId: 7,
      body: body("verse"),
      lyricsMode: undefined,
    });
    expect(deps.save).not.toHaveBeenCalled();
    expect(queue.identity).toEqual({ id: 5, version: 1 });
    expect(queue.state).toBe("saved");
  });

  it("saves a change made during the create against the created note", async () => {
    const deps = makeDeps();
    const creating = deferred<Result<NoteDetail>>();
    deps.create.mockReturnValue(creating.promise);
    deps.save.mockResolvedValue(ok(note(5, 2)));
    const queue = createSaveQueue(null, {}, deps);

    queue.queue({ body: body("first") }, 0);
    const created = queue.flush();
    queue.queue({ body: body("second") }, 0);
    creating.resolve(ok(note(5, 1)));
    await created;

    expect(deps.create).toHaveBeenCalledTimes(1);
    expect(deps.save).toHaveBeenCalledWith(5, 1, { body: body("second") });
  });

  it("creates in the mode the draft opened in unless the user changed it", async () => {
    const deps = makeDeps();
    deps.create.mockResolvedValue(ok(note(5, 1)));
    const queue = createSaveQueue(null, { lyricsMode: true }, deps);

    queue.queue({ body: body("verse") }, 0);
    await queue.flush();

    expect(deps.create).toHaveBeenCalledWith({
      trackId: undefined,
      body: body("verse"),
      lyricsMode: true,
    });
  });

  it("creates nothing and stays in draft state when a blank draft only toggles lyrics mode", async () => {
    const deps = makeDeps();
    const queue = createSaveQueue(null, {}, deps);

    queue.queue({ lyricsMode: true }, 0);
    expect(queue.state).toBe("draft");
    await queue.flush();

    expect(deps.create).not.toHaveBeenCalled();
    expect(queue.identity).toBeNull();
    expect(queue.state).toBe("draft");
  });

  it("follows an in-flight save with exactly one more, however many changes land", async () => {
    const deps = makeDeps();
    const saving = deferred<Result<NoteDetail>>();
    deps.save.mockReturnValueOnce(saving.promise);
    deps.save.mockResolvedValue(ok(note(5, 3)));
    const queue = createSaveQueue({ id: 5, version: 1 }, {}, deps);

    queue.queue({ body: body("one") }, 0);
    const first = queue.flush();
    queue.queue({ body: body("two") }, 0);
    queue.queue({ body: body("three") }, 0);
    saving.resolve(ok(note(5, 2)));
    await first;

    expect(deps.save).toHaveBeenCalledTimes(2);
    // The follow-up presents the version the first save answered with; an
    // older one would come back 409.
    expect(deps.save).toHaveBeenLastCalledWith(5, 2, { body: body("three") });
  });

  it("stops on a 409 but keeps every edit, saving them over the other version once told to", async () => {
    const deps = makeDeps();
    const saving = deferred<Result<NoteDetail>>();
    deps.save.mockReturnValueOnce(saving.promise);
    deps.save.mockResolvedValue(ok(note(5, 5)));
    const theirs = note(5, 4, body("theirs"));
    deps.load.mockResolvedValue(ok(theirs));
    const queue = createSaveQueue(
      { id: 5, version: 1, body: body("base") },
      {},
      deps
    );

    queue.queue({ body: body("one") }, 0);
    const first = queue.flush();
    queue.queue({ body: body("two") }, 0);
    saving.resolve(failed(409));
    await first;

    expect(queue.state).toBe("conflict");
    queue.queue({ body: body("three") }, 0);
    await queue.settle();
    expect(queue.state).toBe("conflict");
    expect(deps.save).toHaveBeenCalledTimes(1);

    await queue.overwrite(theirs);
    expect(deps.save).toHaveBeenLastCalledWith(5, 4, { body: body("three") });
    expect(queue.state).toBe("saved");
  });

  it("keeps the edit that met the 409 when nothing was typed after it", async () => {
    const deps = makeDeps();
    deps.save.mockResolvedValueOnce(failed(409));
    deps.save.mockResolvedValue(ok(note(5, 5)));
    deps.load.mockRejectedValue(new TypeError("Failed to fetch"));
    const queue = createSaveQueue({ id: 5, version: 1 }, {}, deps);

    queue.queue({ body: body("mine") }, 0);
    await queue.flush();
    expect(queue.state).toBe("conflict");

    await queue.overwrite(note(5, 4));
    expect(deps.save).toHaveBeenLastCalledWith(5, 4, { body: body("mine") });
  });

  it("takes up a newer version by itself when its text did not change", async () => {
    const deps = makeDeps();
    deps.save.mockResolvedValueOnce(failed(409));
    deps.save.mockResolvedValue(ok(note(5, 3, body("mine"))));
    deps.load.mockResolvedValue(ok(note(5, 2, body("base"))));
    const queue = createSaveQueue(
      { id: 5, version: 1, body: body("base") },
      {},
      deps
    );

    queue.queue({ body: body("mine") }, 0);
    await queue.flush();

    expect(deps.save).toHaveBeenLastCalledWith(5, 2, { body: body("mine") });
    expect(queue.state).toBe("saved");
    expect(deps.onState).not.toHaveBeenCalledWith("conflict");
  });

  it("saves a pin over new text it never touched and hands that text on", async () => {
    const deps = makeDeps();
    deps.save.mockResolvedValueOnce(failed(409));
    deps.save.mockResolvedValue(ok(note(5, 5, body("theirs"))));
    deps.load.mockResolvedValue(ok(note(5, 4, body("theirs"))));
    const queue = createSaveQueue(
      { id: 5, version: 1, body: body("base") },
      {},
      deps
    );

    queue.queue({ pinned: true }, 0);
    await queue.flush();

    expect(deps.save).toHaveBeenLastCalledWith(5, 4, { pinned: true });
    expect(deps.onTextMoved).toHaveBeenCalledWith(note(5, 5, body("theirs")));
    expect(queue.state).toBe("saved");
  });

  it("never sends text typed onto the old version while a pin caught up", async () => {
    const deps = makeDeps();
    deps.save.mockResolvedValueOnce(failed(409));
    const pinning = deferred<Result<NoteDetail>>();
    deps.save.mockReturnValueOnce(pinning.promise);
    deps.load.mockResolvedValue(ok(note(5, 4, body("theirs"))));
    const queue = createSaveQueue(
      { id: 5, version: 1, body: body("base") },
      {},
      deps
    );

    queue.queue({ pinned: true }, 0);
    const flushed = queue.flush();
    await advanceTimersByTimeAsync(0);
    queue.queue({ body: body("mine") }, 0);
    pinning.resolve(ok(note(5, 5, body("theirs"))));
    await flushed;

    expect(queue.state).toBe("conflict");
    expect(deps.save).toHaveBeenCalledTimes(2);
    expect(deps.onTextMoved).not.toHaveBeenCalled();
  });

  it("creates a draft unlinked when its track was given lyrics meanwhile", async () => {
    const deps = makeDeps();
    deps.create.mockResolvedValueOnce(failed(409));
    deps.create.mockResolvedValue(ok(note(9, 1)));
    const queue = createSaveQueue(null, { trackId: 7 }, deps);

    queue.queue({ body: body("mine") }, 0);
    await queue.flush();
    expect(queue.state).toBe("conflict");

    await queue.createUnlinked();
    expect(deps.create).toHaveBeenLastCalledWith({
      trackId: undefined,
      body: body("mine"),
      lyricsMode: undefined,
    });
    expect(queue.state).toBe("saved");
  });

  it("sends a failed save again by itself, but not one the server refused for good", async () => {
    const deps = makeDeps();
    deps.save.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    deps.save.mockResolvedValueOnce(failed(503));
    deps.save.mockResolvedValueOnce(ok(note(5, 2)));
    deps.save.mockResolvedValue(failed(403));
    const queue = createSaveQueue({ id: 5, version: 1 }, {}, deps);

    queue.queue({ body: body("one") }, 0);
    await queue.flush();
    expect(queue.state).toBe("error");
    await advanceTimersByTimeAsync(5_000);
    expect(queue.state).toBe("error");
    await advanceTimersByTimeAsync(10_000);
    expect(deps.save).toHaveBeenLastCalledWith(5, 1, { body: body("one") });
    expect(queue.state).toBe("saved");

    queue.queue({ body: body("two") }, 0);
    await queue.flush();
    const calls = deps.save.mock.calls.length;
    await advanceTimersByTimeAsync(60_000);
    expect(deps.save).toHaveBeenCalledTimes(calls);
    expect(queue.state).toBe("error");
  });

  it("keeps the edit after a failed save and retries it on the next change", async () => {
    const deps = makeDeps();
    deps.save.mockResolvedValueOnce(failed(500));
    deps.save.mockResolvedValue(ok(note(5, 2)));
    const queue = createSaveQueue({ id: 5, version: 1 }, {}, deps);

    queue.queue({ body: body("one") }, 0);
    await queue.flush();
    expect(queue.state).toBe("error");

    queue.queue({ lyricsMode: true }, 0);
    await queue.flush();

    expect(deps.save).toHaveBeenLastCalledWith(5, 1, {
      body: body("one"),
      lyricsMode: true,
    });
    expect(queue.state).toBe("saved");
  });

  it("recovers after a thrown network error on save and retries on the next settle", async () => {
    const deps = makeDeps();
    deps.save.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    deps.save.mockResolvedValue(ok(note(5, 2)));
    const queue = createSaveQueue({ id: 5, version: 1 }, {}, deps);

    queue.queue({ body: body("verse one") }, 0);
    await queue.settle();
    expect(queue.state).toBe("error");
    expect(deps.save).toHaveBeenCalledTimes(1);

    queue.queue({ lyricsMode: true }, 0);
    await queue.settle();

    expect(deps.save).toHaveBeenCalledTimes(2);
    expect(deps.save).toHaveBeenLastCalledWith(5, 1, {
      body: body("verse one"),
      lyricsMode: true,
    });
    expect(queue.state).toBe("saved");
  });

  it("recovers after a thrown network error on draft create and retries on the next settle", async () => {
    const deps = makeDeps();
    deps.create.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    deps.create.mockResolvedValue(ok(note(9, 1)));
    const queue = createSaveQueue(null, { trackId: 7 }, deps);

    queue.queue({ body: body("chorus") }, 0);
    await queue.settle();
    expect(queue.state).toBe("error");
    expect(queue.identity).toBeNull();

    queue.queue({ body: body("chorus v2") }, 0);
    await queue.settle();

    expect(deps.create).toHaveBeenCalledTimes(2);
    expect(deps.create).toHaveBeenLastCalledWith({
      trackId: 7,
      body: body("chorus v2"),
      lyricsMode: undefined,
    });
    expect(queue.identity).toEqual({ id: 9, version: 1 });
    expect(queue.state).toBe("saved");
  });

  it("cancels queued edits so unmount settle never patches a deleted note", async () => {
    const deps = makeDeps();
    deps.save.mockResolvedValue(ok(note(5, 2)));
    const queue = createSaveQueue({ id: 5, version: 1 }, {}, deps);

    queue.queue({ body: body("stale edit") }, 1500);
    queue.cancel();
    await queue.settle();

    expect(deps.save).not.toHaveBeenCalled();
  });

  it("defers reading a lazy body until flush and preserves the snapshot across retries", async () => {
    const deps = makeDeps();
    deps.save.mockResolvedValueOnce(failed(500));
    deps.save.mockResolvedValueOnce(ok(note(5, 2)));
    const queue = createSaveQueue({ id: 5, version: 1 }, {}, deps);

    let current = body("draft one");
    const readBody = mock(() => current);

    queue.queue({ body: readBody }, 1500);
    current = body("draft two");
    queue.queue({ body: readBody }, 1500);

    // Queuing never invokes the lazy reader.
    expect(readBody).not.toHaveBeenCalled();

    // First flush materializes the latest body once; it fails with 500.
    await queue.flush();
    expect(readBody).toHaveBeenCalledTimes(1);
    expect(deps.save).toHaveBeenLastCalledWith(5, 1, {
      body: body("draft two"),
    });
    expect(queue.state).toBe("error");

    // Retrying via settle re-sends the captured snapshot without re-reading.
    current = body("unrelated later value");
    await queue.settle();
    expect(readBody).toHaveBeenCalledTimes(1);
    expect(deps.save).toHaveBeenLastCalledWith(5, 1, {
      body: body("draft two"),
    });
    expect(queue.state).toBe("saved");
  });
});
