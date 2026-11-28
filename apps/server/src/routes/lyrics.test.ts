import { beforeAll, describe, expect, it } from "bun:test";
import { loadPronunciation } from "../lib/pronunciation.js";
import { loadThesaurus } from "../lib/thesaurus.js";
import { setupSuite } from "../test/fixtures.js";

beforeAll(async () => {
  await Promise.all([loadPronunciation(), loadThesaurus()]);
});

const suite = setupSuite("Lyrics");
const { request } = suite;

describe("lyrics endpoints", () => {
  it("rejects anonymous callers on analyze, rhymes, and synonyms", async () => {
    expect(
      (
        await request("anonymous", "/lyrics/analyze", {
          method: "POST",
          body: JSON.stringify({ words: ["car"] }),
        })
      ).status
    ).toBe(401);
    expect((await request("anonymous", "/lyrics/rhymes?word=car")).status).toBe(
      401
    );
    expect(
      (await request("anonymous", "/lyrics/synonyms?word=car")).status
    ).toBe(401);
  });

  it("POST /lyrics/analyze returns ordered syllable counts, estimates unknowns, and enforces batch bounds", async () => {
    const res = await request("outsider", "/lyrics/analyze", {
      method: "POST",
      body: JSON.stringify({ words: ["car", "Water,", "finna"] }),
    });
    expect(res.status).toBe(200);
    const { words } = await res.json();
    expect(words).toHaveLength(3);
    expect(words[0]).toMatchObject({
      word: "car",
      syllables: 1,
      estimated: false,
    });
    expect(words[1]).toMatchObject({
      word: "Water,",
      syllables: 2,
      estimated: false,
    });
    expect(words[2]).toMatchObject({ word: "finna", estimated: true });

    expect(
      (
        await request("outsider", "/lyrics/analyze", {
          method: "POST",
          body: JSON.stringify({ words: [] }),
        })
      ).status
    ).toBe(400);
    expect(
      (
        await request("outsider", "/lyrics/analyze", {
          method: "POST",
          body: JSON.stringify({
            words: Array.from({ length: 501 }, () => "car"),
          }),
        })
      ).status
    ).toBe(400);
  });

  it("GET /lyrics/rhymes returns disjoint perfect/near rhymes capped by limit and empty for unknown words", async () => {
    const res = await request("outsider", "/lyrics/rhymes?word=car&limit=3");
    expect(res.status).toBe(200);
    const body = await res.json();
    const perfectWords = body.perfect.map((e: { word: string }) => e.word);
    const nearWords = body.near.map((e: { word: string }) => e.word);
    expect(perfectWords.length).toBeLessThanOrEqual(3);
    expect(nearWords.length).toBeLessThanOrEqual(3);
    expect(perfectWords.some((w: string) => nearWords.includes(w))).toBe(false);

    const unknown = await request("outsider", "/lyrics/rhymes?word=zzzzq");
    expect(unknown.status).toBe(200);
    expect(await unknown.json()).toMatchObject({
      syllables: null,
      perfect: [],
      near: [],
    });
  });

  it("GET /lyrics/synonyms returns WordNet senses and sets private cache header", async () => {
    const res = await request("outsider", "/lyrics/synonyms?word=car");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=86400");
    const body = await res.json();
    const words = body.senses.flatMap((s: { words: string[] }) => s.words);
    expect(words).toContain("automobile");
  });
});
