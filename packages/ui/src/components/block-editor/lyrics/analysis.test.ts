import { BlockNoteEditor } from "@blocknote/core";
import type { Node } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
import type { Decoration, EditorView } from "prosemirror-view";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  jest,
} from "bun:test";
import { advanceTimersByTimeAsync } from "@workspace/test/timers";
import {
  analysisKey,
  createAnalysisPlugin,
  decorate,
  groups,
  lyricsAnalysis,
  holdCounts,
  readLines,
  scheme,
  sectionStats,
  type HeldCount,
  type LineFacts,
} from "./analysis";
import type { LyricsDictionary, WordAnalysis } from "./context";
import { lyricsSchema } from "./schema";
import { lastWord, words } from "./text";

type LyricsBlock = (typeof lyricsSchema)["PartialBlock"];

const line = (text: string): LyricsBlock => ({
  type: "paragraph",
  content: text,
});
const section = (label: string): LyricsBlock => ({
  type: "section",
  content: label,
});

const editorOf = (blocks: LyricsBlock[]) =>
  BlockNoteEditor.create({ schema: lyricsSchema, initialContent: blocks });

const docOf = (blocks: LyricsBlock[]) => editorOf(blocks).prosemirrorState.doc;

const word = (
  text: string,
  syllables: number,
  rhymeKey: string | null,
  estimated = false,
  slantKeys: string[] = rhymeKey ? [`v:${rhymeKey}`] : []
): WordAnalysis => ({ word: text, syllables, rhymeKey, estimated, slantKeys });

const cacheOf = (...entries: WordAnalysis[]) =>
  new Map(entries.map((e) => [e.word.toLowerCase(), e]));

const RHYMES = cacheOf(
  word("cat", 1, "at"),
  word("hat", 1, "at"),
  word("mat", 1, "at"),
  word("back", 1, "ack", false, ["v:at"]),
  word("bad", 1, "ad", false, ["v:at"]),
  word("the", 1, "uh"),
  word("blue", 1, "oo"),
  word("true", 1, "oo"),
  word("sky", 1, "eye")
);

const attrsOf = (deco: Decoration) =>
  (deco as unknown as { type: { attrs: Record<string, string> } }).type.attrs;

const withHardBreak = (): Node => {
  const editor = editorOf([line("cat hat"), line("the mat")]);
  const json = editor.prosemirrorState.doc.toJSON() as {
    content: [{ content: [{ content: [{ content: unknown[] }] }] }];
  };
  json.content[0].content[0].content[0].content.push({ type: "hardBreak" });
  return editor.pmSchema.nodeFromJSON(json);
};

describe("lyrics analysis", () => {
  it("tokenizes words with apostrophes, curly quotes, hyphens, and lastWord", () => {
    expect(words("Don't stop, believin'")).toEqual([
      "Don't",
      "stop",
      "believin'",
    ]);
    expect(words("a well-worn coat")).toEqual(["a", "well-worn", "coat"]);
    expect(words("don’t")).toEqual(["don't"]);
    expect(words("café naïve über")).toEqual(["café", "naïve", "über"]);
    expect(lastWord("Don't stop, believin'")).toBe("believin'");
    expect(lastWord("  —  ")).toBeNull();
  });

  it("readLines computes syllables, unknowns, estimates, rhyme keys, lastWordRange, and sections", () => {
    const doc = docOf([section("Chorus"), line("cat hat")]);
    const lines = readLines(doc, RHYMES);
    expect(lines.map((l) => l.kind)).toEqual(["section", "line"]);
    expect(lines[1]).toMatchObject({
      text: "cat hat",
      syllables: 2,
      estimated: false,
      rhymeKey: "at",
      unknown: [],
    });
    expect(
      doc.textBetween(
        lines[1]!.lastWordRange!.from,
        lines[1]!.lastWordRange!.to
      )
    ).toBe("hat");

    const [withUnknown] = readLines(docOf([line("zzz cat")]), RHYMES);
    expect(withUnknown!.syllables).toBeNull();
    expect(withUnknown!.unknown).toEqual(["zzz"]);
    expect(withUnknown!.lastWordRange).toEqual({ from: 7, to: 10 });

    const estCache = cacheOf(word("cat", 1, "at"), word("zzz", 2, "zz", true));
    const [estEnd] = readLines(docOf([line("cat zzz")]), estCache);
    expect(estEnd!.syllables).toBe(3);
    expect(estEnd!.estimated).toBe(true);
    expect(estEnd!.rhymeKey).toBeNull();
    expect(readLines(docOf([line("zzz cat")]), estCache)[0]!.rhymeKey).toBe(
      "at"
    );
  });

  it("holdCounts retains previous counts while new words are pending and clears on empty line", () => {
    const block = (text: string): LyricsBlock => ({
      id: "line-1",
      type: "paragraph",
      content: text,
    });
    const memory = new Map<string, HeldCount>();
    holdCounts(readLines(docOf([block("cat hat")]), RHYMES), memory);
    expect(memory.get("line-1")).toEqual({ syllables: 2, estimated: false });

    const [pending] = holdCounts(
      readLines(docOf([block("cat hat zz")]), RHYMES),
      memory
    );
    expect(pending!.syllables).toBe(2);
    expect(pending!.unknown).toEqual(["zz"]);

    const [cleared] = holdCounts(readLines(docOf([block("")]), RHYMES), memory);
    expect(cleared!.syllables).toBeNull();
    expect(memory.has("line-1")).toBe(false);
  });

  it("splits groups at sections and computes section syllable averages", () => {
    const kinds = (...ks: LineFacts["kind"][]) =>
      ks.map((kind) => ({ kind }) as LineFacts);
    expect(groups(kinds("line", "section", "line", "line"))).toEqual([
      [0],
      [2, 3],
    ]);

    const lines = readLines(
      docOf([line("cat"), line("cat"), line("cat hat"), { type: "paragraph" }]),
      RHYMES
    );
    expect(sectionStats(lines, [0, 1, 2, 3])).toEqual({
      lines: 3,
      average: 1.3,
    });

    const partial = readLines(docOf([line("cat"), line("zzz")]), RHYMES);
    expect(sectionStats(partial, [0, 1])).toEqual({ lines: 2, average: 1 });
    expect(sectionStats(partial, [1])).toEqual({ lines: 1, average: null });
  });

  it("assigns perfect and slant rhyme schemes per section in appearance order", () => {
    const read = (blocks: LyricsBlock[]) => readLines(docOf(blocks), RHYMES);
    const letters = (lines: LineFacts[], group: number[]) =>
      group.map((i) => scheme(lines, group).get(i)?.letter ?? null);

    expect(
      letters(
        read([
          line("the cat"),
          line("the blue"),
          line("the hat"),
          line("the true"),
        ]),
        [0, 1, 2, 3]
      )
    ).toEqual(["A", "B", "A", "B"]);

    expect(
      letters(
        read([line("the cat"), line("the sky"), line("the hat")]),
        [0, 1, 2]
      )
    ).toEqual(["A", null, "A"]);

    const mixed = scheme(
      read([line("the cat"), line("the hat"), line("the back")]),
      [0, 1, 2]
    );
    expect(mixed.get(0)).toEqual({ letter: "A", index: 0, slant: false });
    expect(mixed.get(2)).toEqual({ letter: "a", index: 0, slant: true });

    const slantFirst = scheme(
      read([
        line("the back"),
        line("the bad"),
        line("the blue"),
        line("the true"),
      ]),
      [0, 1, 2, 3]
    );
    expect(slantFirst.get(0)).toEqual({ letter: "a", index: 0, slant: true });
    expect(slantFirst.get(2)).toEqual({ letter: "B", index: 1, slant: false });

    const sectioned = read([
      section("Verse"),
      line("the blue"),
      line("the true"),
      section("Chorus"),
      line("the cat"),
      line("the hat"),
    ]);
    expect(letters(sectioned, [1, 2])).toEqual(["A", "A"]);
    expect(letters(sectioned, [4, 5])).toEqual(["A", "A"]);
  });

  it("matches earliest cluster, transitive slant joins, and multi-key loose lines deterministically", () => {
    const fact = (rhymeKey: string | null, slantKeys: string[]): LineFacts => ({
      pos: 0,
      size: 2,
      id: null,
      kind: "line",
      text: "word",
      syllables: 1,
      estimated: false,
      rhymeKey,
      slantKeys,
      lastWordRange: null,
      unknown: [],
    });

    // Cluster 0 ("A"): lines 0,1 with slant key kA.
    // Cluster 1 ("B"): lines 2,3 with slant key kB.
    // Line 4 lists kB before kA, yet must still join earliest cluster A and
    // contribute its extra key kBridge so line 5 transitively joins cluster A.
    // Lines 6 and 7 are loose and share two slant keys (kX, kY) — deduplicated
    // into a single slant cluster "c". Line 8 shares nothing.
    const lines: LineFacts[] = [
      fact("aa", ["kA"]),
      fact("aa", ["kA"]),
      fact("bb", ["kB"]),
      fact("bb", ["kB"]),
      fact("x1", ["kB", "kA", "kBridge"]),
      fact("x2", ["kBridge"]),
      fact("l1", ["kX", "kY"]),
      fact("l2", ["kY", "kX"]),
      fact("l3", ["kSolo"]),
    ];
    const sch = scheme(lines, [0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(sch.get(4)).toEqual({ letter: "a", index: 0, slant: true });
    expect(sch.get(5)).toEqual({ letter: "a", index: 0, slant: true });
    expect(sch.get(6)).toEqual({ letter: "c", index: 2, slant: true });
    expect(sch.get(7)).toEqual({ letter: "c", index: 2, slant: true });
    expect(sch.get(8)).toBeUndefined();

    // Verify large stanza (500 loose lines across 100 slant buckets) clusters cleanly.
    const large: LineFacts[] = Array.from({ length: 500 }, (_, i) =>
      fact(`r${i}`, [`s${i % 100}`])
    );
    const largeGroup = large.map((_, i) => i);
    const largeScheme = scheme(large, largeGroup);
    expect(largeScheme.size).toBe(500);
    expect(largeScheme.get(0)).toEqual({ letter: "a", index: 0, slant: true });
    expect(largeScheme.get(100)).toEqual({
      letter: "a",
      index: 0,
      slant: true,
    });
    expect(largeScheme.get(99)).toEqual({
      letter: "v3",
      index: 99,
      slant: true,
    });
  });

  it("decorates syllables, perfect/slant rhymes, estimates, section stats, and skips hardBreak underlines", () => {
    const doc = docOf([
      section("Chorus"),
      line("the cat"),
      line("the hat"),
      line("the back"),
    ]);
    const attrs = decorate(doc, readLines(doc, RHYMES)).find().map(attrsOf);
    expect(attrs).toContainEqual(
      expect.objectContaining({
        "data-syllables": "2",
        "data-rhyme": "A",
        style: "--rhyme-index:0",
      })
    );
    expect(attrs).toContainEqual(
      expect.objectContaining({
        "data-rhyme": "a",
        style: "--rhyme-index:0",
      })
    );
    expect(attrs).toContainEqual(
      expect.objectContaining({ class: "lyric-rhyme lyric-rhyme-slant" })
    );
    expect(attrs).toContainEqual(
      expect.objectContaining({
        "data-section-lines": "3",
        "data-section-average": "2",
      })
    );

    const estDoc = docOf([line("zzz")]);
    expect(
      decorate(estDoc, readLines(estDoc, cacheOf(word("zzz", 2, null, true))))
        .find()
        .map(attrsOf)
    ).toEqual([{ "data-syllables": "2", "data-syllables-estimated": "true" }]);

    const emptyDoc = docOf([{ type: "paragraph" }]);
    expect(decorate(emptyDoc, readLines(emptyDoc, RHYMES)).find()).toEqual([]);

    const hbDoc = withHardBreak();
    const hbAttrs = decorate(hbDoc, readLines(hbDoc, RHYMES))
      .find()
      .map(attrsOf);
    expect(hbAttrs.filter((a) => a["data-rhyme"] === "A")).toHaveLength(2);
    expect(hbAttrs.filter((a) => a.class === "lyric-rhyme")).toHaveLength(1);
  });
});

describe("the analysis plugin", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("registers through lyricsAnalysis, debounces dictionary lookups, and handles null dictionary", async () => {
    const editor = BlockNoteEditor.create({
      schema: lyricsSchema,
      extensions: [lyricsAnalysis(null)],
      initialContent: [line("cat hat")],
    });
    const { plugins } = (
      editor._tiptapEditor as unknown as {
        extensionManager: { plugins: { spec: { key?: unknown } }[] };
      }
    ).extensionManager;
    expect(plugins.some((p) => p.spec.key === analysisKey)).toBe(true);

    const noDict = createAnalysisPlugin(null);
    const noDictState = EditorState.create({
      doc: docOf([line("cat hat")]),
      plugins: [noDict],
    });
    expect(() =>
      noDict.spec.view!({
        state: noDictState,
        isDestroyed: false,
      } as unknown as EditorView)
    ).not.toThrow();

    const analyze = mock(async (ws: string[]) =>
      ws.map((w) => word(w, 1, "at"))
    );
    const plugin = createAnalysisPlugin({
      analyze,
    } as unknown as LyricsDictionary);
    let state = EditorState.create({
      doc: docOf([line("cat hat")]),
      plugins: [plugin],
    });
    const view = {
      get state() {
        return state;
      },
      isDestroyed: false,
      dispatch: (tr: ReturnType<typeof state.tr.setMeta>) => {
        state = state.apply(tr);
      },
    } as unknown as EditorView;

    plugin.spec.view!(view);
    expect(analysisKey.getState(state)!.set.find()).toEqual([]);
    await advanceTimersByTimeAsync(300);
    expect(analyze).toHaveBeenCalledWith(["cat", "hat"]);
    expect(
      analysisKey
        .getState(state)!
        .set.find()
        .map(attrsOf)
        .some((a) => a["data-syllables"] === "2")
    ).toBe(true);
  });

  const appendWord = (current: EditorState, extra: string) => {
    let insertPos = 0;
    current.doc.descendants((node, pos) => {
      if (node.type.name === "paragraph") {
        insertPos = pos + node.nodeSize - 1;
        return false;
      }
      return true;
    });
    return current.apply(current.tr.insertText(` ${extra}`, insertPos));
  };

  it("caches unresolved dictionary misses so subsequent edits do not re-fetch them", async () => {
    const analyze = mock(async (ws: string[]) =>
      ws.filter((w) => w === "cat").map((w) => word(w, 1, "at"))
    );
    const plugin = createAnalysisPlugin({
      analyze,
    } as unknown as LyricsDictionary);
    let state = EditorState.create({
      doc: docOf([line("cat zzzblorf")]),
      plugins: [plugin],
    });
    const view = {
      get state() {
        return state;
      },
      isDestroyed: false,
      dispatch: (tr: ReturnType<typeof state.tr.setMeta>) => {
        state = state.apply(tr);
      },
    } as unknown as EditorView;

    const handle = plugin.spec.view!(view);
    await advanceTimersByTimeAsync(300);
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(analyze).toHaveBeenLastCalledWith(["cat", "zzzblorf"]);
    expect(analysisKey.getState(state)!.unknown).toEqual([]);

    // Edit the document to add a new word; the previously unresolved word must
    // not be requested again.
    const prevState = state;
    state = appendWord(state, "hat");
    handle.update?.(view, prevState);
    await advanceTimersByTimeAsync(300);
    expect(analyze).toHaveBeenCalledTimes(2);
    expect(analyze).toHaveBeenLastCalledWith(["hat"]);
    handle.destroy?.();
  });

  it("handles dictionary.analyze rejections without unhandled rejections and backs off before retrying", async () => {
    let shouldFail = true;
    const analyze = mock(async (ws: string[]) => {
      if (shouldFail) {
        throw new Error("503 service unavailable");
      }
      return ws.map((w) => word(w, 1, "at"));
    });
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);

    try {
      const plugin = createAnalysisPlugin({
        analyze,
      } as unknown as LyricsDictionary);
      let state = EditorState.create({
        doc: docOf([line("cat")]),
        plugins: [plugin],
      });
      const view = {
        get state() {
          return state;
        },
        isDestroyed: false,
        dispatch: (tr: ReturnType<typeof state.tr.setMeta>) => {
          state = state.apply(tr);
        },
      } as unknown as EditorView;

      const handle = plugin.spec.view!(view);
      await advanceTimersByTimeAsync(300);
      expect(analyze).toHaveBeenCalledTimes(1);
      expect(unhandled).toEqual([]);

      // Editing during the failure cooldown must not hammer the backend.
      const prev1 = state;
      state = appendWord(state, "hat");
      handle.update?.(view, prev1);
      await advanceTimersByTimeAsync(300);
      expect(analyze).toHaveBeenCalledTimes(1);

      // Once cooldown elapses, the next edit retries and resolves cleanly.
      shouldFail = false;
      await advanceTimersByTimeAsync(5_000);
      const prev2 = state;
      state = appendWord(state, "bat");
      handle.update?.(view, prev2);
      await advanceTimersByTimeAsync(300);
      expect(analyze).toHaveBeenCalledTimes(2);
      expect(analysisKey.getState(state)!.unknown).toEqual([]);
      expect(unhandled).toEqual([]);
      handle.destroy?.();
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("maps decorations synchronously on rapid edits and coalesces recomputation into one debounced pass", async () => {
    const analyze = mock(async (ws: string[]) =>
      ws.map((w) => word(w, 1, "at"))
    );
    const plugin = createAnalysisPlugin({
      analyze,
    } as unknown as LyricsDictionary);
    let state = EditorState.create({
      doc: docOf([line("cat")]),
      plugins: [plugin],
    });
    const dispatches: unknown[] = [];
    const view = {
      get state() {
        return state;
      },
      isDestroyed: false,
      dispatch: (tr: ReturnType<typeof state.tr.setMeta>) => {
        dispatches.push(tr.getMeta(analysisKey));
        state = state.apply(tr);
      },
    } as unknown as EditorView;

    const handle = plugin.spec.view!(view);
    await advanceTimersByTimeAsync(300);
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(
      analysisKey
        .getState(state)!
        .set.find()
        .map(attrsOf)
        .some((a) => a["data-syllables"] === "1")
    ).toBe(true);

    dispatches.length = 0;

    // Three rapid edits within the 120 ms recompute debounce window.
    for (const nextWord of ["cat", "cat", "cat"]) {
      const prev = state;
      state = appendWord(state, nextWord);
      handle.update?.(view, prev);
      await advanceTimersByTimeAsync(40);
    }

    // Decorations are still mapped (showing the previous count of 1) and no
    // recompute transaction has fired yet.
    expect(dispatches).toEqual([]);
    expect(
      analysisKey
        .getState(state)!
        .set.find()
        .map(attrsOf)
        .some((a) => a["data-syllables"] === "1")
    ).toBe(true);

    // After the trailing debounce settles, exactly one recompute runs and
    // updates the syllable count from cached words (1 + 3 = 4).
    await advanceTimersByTimeAsync(120);
    expect(dispatches).toEqual(["recompute"]);
    expect(
      analysisKey
        .getState(state)!
        .set.find()
        .map(attrsOf)
        .some((a) => a["data-syllables"] === "4")
    ).toBe(true);

    // Adding an unknown word holds the resolved count of 4 across the 120 ms
    // recompute until the 300 ms dictionary fetch resolves.
    const prevUnknown = state;
    state = appendWord(state, "hat");
    handle.update?.(view, prevUnknown);
    await advanceTimersByTimeAsync(120);
    expect(
      analysisKey
        .getState(state)!
        .set.find()
        .map(attrsOf)
        .some((a) => a["data-syllables"] === "4")
    ).toBe(true);
    expect(analysisKey.getState(state)!.unknown).toEqual(["hat"]);

    await advanceTimersByTimeAsync(180);
    expect(analyze).toHaveBeenCalledTimes(2);
    expect(
      analysisKey
        .getState(state)!
        .set.find()
        .map(attrsOf)
        .some((a) => a["data-syllables"] === "5")
    ).toBe(true);

    handle.destroy?.();
  });
});
