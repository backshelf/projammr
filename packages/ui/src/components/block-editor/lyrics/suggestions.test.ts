import { describe, expect, it, mock } from "bun:test";
import type { LyricsDictionary } from "./context";
import type { LyricsEditor } from "./schema";
import { abortable, rhymeItems, synonymItems } from "./suggestions";

const editor = () =>
  ({ insertInlineContent: mock() }) as unknown as LyricsEditor & {
    insertInlineContent: ReturnType<typeof mock>;
  };

const dictionary = (
  overrides: Partial<LyricsDictionary>
): LyricsDictionary => ({
  analyze: mock(async () => []),
  rhymes: mock(async () => ({ perfect: [], near: [] })),
  synonyms: mock(async () => []),
  ...overrides,
});

describe("lyrics suggestions", () => {
  it("rhymeItems lists perfect before near rhymes with syllable badges and inserts chosen word", async () => {
    const target = editor();
    const items = await rhymeItems(
      target,
      dictionary({
        rhymes: async () => ({
          perfect: [
            { word: "silver", syllables: 2, score: 300 },
            { word: "river", syllables: 2, score: 280 },
          ],
          near: [{ word: "deliver", syllables: 3, score: 120 }],
        }),
      }),
      "quiver",
      new AbortController().signal
    );

    expect(items.map((item) => [item.group, item.title, item.badge])).toEqual([
      ["Perfect", "silver", "2"],
      ["Perfect", "river", "2"],
      ["Near", "deliver", "3"],
    ]);

    items[1]!.onItemClick();
    expect(target.insertInlineContent).toHaveBeenCalledWith("river");
  });

  it("synonymItems groups words by part of speech with definitions", async () => {
    const items = await synonymItems(
      editor(),
      dictionary({
        synonyms: async () => [
          { pos: "noun", definition: "a burning", words: ["blaze", "flame"] },
          { pos: "verb", definition: "to burn", words: ["blaze"] },
        ],
      }),
      "fire",
      new AbortController().signal
    );

    expect(items).toMatchObject([
      { title: "blaze", group: "noun", subtext: "a burning" },
      { title: "flame", group: "noun", subtext: "a burning" },
      { title: "blaze", group: "verb", subtext: "to burn" },
    ]);
  });

  it("abortable aborts superseded queries and resolves [] on failure", async () => {
    const signals: AbortSignal[] = [];
    const getItems = abortable(async (_query: string, signal: AbortSignal) => {
      signals.push(signal);
      return [];
    });

    await getItems("qui");
    await getItems("quiv");
    expect(signals[0]!.aborted).toBe(true);
    expect(signals[1]!.aborted).toBe(false);

    const failing = abortable(async () => {
      throw new Error("aborted");
    });
    await expect(failing("quiver")).resolves.toEqual([]);
  });
});
