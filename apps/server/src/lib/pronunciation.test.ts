import { describe, expect, it } from "bun:test";
import {
  analyzeWord,
  buildPronunciation,
  findRhymes,
  rhymeKey,
  slantKeys,
} from "./pronunciation.js";

const entries: Record<string, string> = {
  abductor: "AE0 B D AH1 K T ER0",
  "abductor(2)": "AH0 B D AH1 K T ER0",
  accredit: "AH0 K R EH2 D AH0 T",
  almanzar: "AA0 L M AA0 N Z AA1 R",
  bar: "B AA1 R",
  bottle: "B AA1 T AH0 L",
  boxcar: "B AA1 K S K AA2 R",
  car: "K AA1 R",
  checkered: "CH EH1 K ER0 D",
  "don't": "D OW1 N T",
  guitar: "G IH0 T AA1 R",
  "livin'": "L IH1 V IH0 N",
  "r.": "AA1 R",
  record: "R AH0 K AO1 R D",
  "record(2)": "R EH1 K ER0 D",
  reward: "R IH0 W AO1 R D",
  shh: "SH",
  sonar: "S OW1 N AA0 R",
  star: "S T AA1 R",
  water: "W AO1 T ER0",
  wine: "W AY1 N",
};

const p = buildPronunciation(entries);
const words = (list: { word: string }[]) => list.map((entry) => entry.word);
const nothingIsCommon = () => false;

describe("pronunciation", () => {
  it("analyses dictionary words, punctuation, trailing apostrophes, hyphenated compounds, and off-dictionary estimates", () => {
    expect(analyzeWord(p, "Record")).toEqual({
      word: "Record",
      syllables: 2,
      estimated: false,
      rhymeKey: "AO R D",
      slantKeys: ["v:AO", "t:AO R D"],
    });
    expect(analyzeWord(p, "Don't,").estimated).toBe(false);
    expect(analyzeWord(p, "livin'").estimated).toBe(false);
    expect(analyzeWord(p, "livin").estimated).toBe(true);
    expect(analyzeWord(p, "wine-bottle")).toMatchObject({
      syllables: 3,
      estimated: false,
    });

    const unknown = analyzeWord(p, "skrrt");
    expect(unknown.estimated).toBe(true);
    expect(unknown.syllables).toBeGreaterThanOrEqual(1);
    expect(unknown.rhymeKey).toBeNull();
    expect(unknown.slantKeys).toEqual([]);
  });

  it("handles secondary-stress fallback and vowelless words", () => {
    expect(rhymeKey(entries.accredit!.split(" "))).toBe("EH D AH T");
    expect(rhymeKey(entries.shh!.split(" "))).toBeNull();
    expect(slantKeys(entries.shh!.split(" "))).toEqual([]);
  });

  it("files multi-pronunciation headwords under every variant key without duplicating shared keys", () => {
    expect(p.perfect.get("AO R D")).toEqual(["record", "reward"]);
    expect(p.perfect.get("EH K ER D")).toEqual(["checkered", "record"]);
    expect(p.perfect.get("AH K T ER")).toEqual(["abductor"]);
  });

  it("finds perfect and disjoint near rhymes, excludes self/abbreviations, and ranks common words before capping", () => {
    const result = findRhymes(p, "star", nothingIsCommon, 10);
    expect(words(result.perfect).sort()).toEqual([
      "almanzar",
      "bar",
      "car",
      "guitar",
    ]);
    expect(words(result.near).sort()).toEqual(["boxcar", "sonar"]);
    expect(words(result.perfect)).not.toContain("star");
    expect(words(result.perfect)).not.toContain("r.");

    const capped = findRhymes(p, "car", (word) => word === "almanzar", 2);
    expect(words(capped.perfect)).toEqual(["almanzar", "bar"]);

    expect(findRhymes(p, "skrrt", nothingIsCommon, 10)).toEqual({
      word: "skrrt",
      syllables: null,
      perfect: [],
      near: [],
    });
  });

  it("matches full-sort ranking across all tie-breaking keys and limits", () => {
    const richEntries: Record<string, string> = {
      ...entries,
      // Perfect rhymes for `car` (AA R) exercising commonness, syllable distance,
      // word length, and localeCompare ties.
      far: "F AA1 R",
      jar: "JH AA1 R",
      par: "P AA1 R",
      tar: "T AA1 R",
      czar: "Z AA1 R",
      scar: "S K AA1 R",
      spar: "S P AA1 R",
      afar: "AH0 F AA1 R",
      bizarre: "B IH0 Z AA1 R",
      cigar: "S IH0 G AA1 R",
      seminar: "S EH1 M AH0 N AA2 R",
      superstar: "S UW1 P ER0 S T AA2 R",
      // Near rhymes for `car` (tail `AA R`) with varying shared suffix lengths.
      radar: "R EY1 D AA0 R", // shares AA R (2)
      avatar: "AE1 V AH0 T AA2 R", // shares AA R (2)
      nascar: "N AE1 S K AA2 R", // shares K AA R (3)
      streetcar: "S T R IY1 T K AA2 R", // shares K AA R (3)
      railcar: "R EY1 L K AA2 R", // shares K AA R (3)
      sidecar: "S AY1 D K AA2 R", // shares K AA R (3)
      motorcar: "M OW1 T ER0 K AA2 R", // shares K AA R (3)
      "car's": "K AA1 R Z",
    };
    const rich = buildPronunciation(richEntries);
    const commonWords = new Set([
      "far",
      "jar",
      "scar",
      "spar",
      "afar",
      "cigar",
      "nascar",
      "sidecar",
      "radar",
    ]);
    const isCommon = (word: string) => commonWords.has(word);

    const stripStress = (phones: string[]) =>
      phones.map((ph) => ph.replace(/\d$/, ""));
    const syllablesOf = (phones: string[]) =>
      phones.filter((ph) => /\d$/.test(ph)).length;
    const sharedSuffix = (a: string[], b: string[]) => {
      let n = 0;
      while (
        n < a.length &&
        n < b.length &&
        a[a.length - 1 - n] === b[b.length - 1 - n]
      ) {
        n++;
      }
      return n;
    };

    const referenceFindRhymes = (query: string, limit: number) => {
      const variants = rich.entries.get(query.toLowerCase())!;
      const querySyllables = syllablesOf(variants[0]!);
      if (limit <= 0) {
        return {
          word: query,
          syllables: querySyllables,
          perfect: [],
          near: [],
        };
      }
      const headword = query.toLowerCase();
      const excluded = (word: string) =>
        word === headword ||
        word.startsWith(`${headword}'`) ||
        word.includes(".");
      const rank = (
        a: { word: string; syllables: number; score: number },
        b: { word: string; syllables: number; score: number }
      ) =>
        b.score - a.score ||
        Number(isCommon(b.word)) - Number(isCommon(a.word)) ||
        Math.abs(a.syllables - querySyllables) -
          Math.abs(b.syllables - querySyllables) ||
        a.word.length - b.word.length ||
        a.word.localeCompare(b.word);

      const seen = new Set<string>();
      const perfectKeys = new Set(
        variants.map(rhymeKey).filter((k): k is string => k !== null)
      );
      const perfect: { word: string; syllables: number; score: number }[] = [];
      for (const key of perfectKeys) {
        for (const word of rich.perfect.get(key) ?? []) {
          if (excluded(word) || seen.has(word)) continue;
          seen.add(word);
          const phones = rich.entries.get(word)![0]!;
          perfect.push({ word, syllables: syllablesOf(phones), score: 0 });
        }
      }

      const tailKeys = new Set(
        variants
          .flatMap((v) => slantKeys(v))
          .filter((k) => k.startsWith("t:"))
          .map((k) => k.slice(2))
      );
      const strippedQuery = variants.map(stripStress);
      const near: { word: string; syllables: number; score: number }[] = [];
      for (const key of tailKeys) {
        for (const word of rich.tail.get(key) ?? []) {
          if (excluded(word) || seen.has(word)) continue;
          seen.add(word);
          const phones = rich.entries.get(word)![0]!;
          const other = stripStress(phones);
          const score = Math.max(
            ...strippedQuery.map((v) => sharedSuffix(v, other))
          );
          near.push({ word, syllables: syllablesOf(phones), score });
        }
      }

      return {
        word: query,
        syllables: querySyllables,
        perfect: perfect.sort(rank).slice(0, limit),
        near: near.sort(rank).slice(0, limit),
      };
    };

    for (const query of ["car", "record", "star"]) {
      for (const limit of [0, 1, 2, 3, 5, 10, 50]) {
        expect(findRhymes(rich, query, isCommon, limit)).toEqual(
          referenceFindRhymes(query, limit)
        );
      }
    }

    // Disjointness holds even when limit is smaller than the perfect bucket.
    const small = findRhymes(rich, "car", isCommon, 1);
    expect(small.perfect).toHaveLength(1);
    expect(small.near).toHaveLength(1);
    const allPerfect = new Set(
      words(findRhymes(rich, "car", isCommon, 100).perfect)
    );
    expect(allPerfect.has(small.near[0]!.word)).toBe(false);

    // Non-positive limits return empty lists while preserving syllable count.
    expect(findRhymes(rich, "car", isCommon, -5)).toEqual({
      word: "car",
      syllables: 1,
      perfect: [],
      near: [],
    });
  });

  it("calls isCommon at most once per unique candidate and skips lower-scoring near rhymes when the heap is full", () => {
    const scoredEntries: Record<string, string> = {
      car: "K AA1 R",
      // High-scoring near rhymes (shared suffix K AA R = 3)
      boxcar: "B AA1 K S K AA2 R",
      sidecar: "S AY1 D K AA2 R",
      railcar: "R EY1 L K AA2 R",
      // Lower-scoring near rhymes (shared suffix AA R = 2), listed after high-scoring ones
      sonar: "S OW1 N AA0 R",
      radar: "R EY1 D AA0 R",
      // Perfect rhymes
      bar: "B AA1 R",
      far: "F AA1 R",
      star: "S T AA1 R",
    };
    const scored = buildPronunciation(scoredEntries);
    const callCounts = new Map<string, number>();
    const trackedIsCommon = (word: string) => {
      callCounts.set(word, (callCounts.get(word) ?? 0) + 1);
      return word === "bar" || word === "boxcar" || word === "sidecar";
    };

    const result = findRhymes(scored, "car", trackedIsCommon, 2);
    expect(words(result.near)).toEqual(["boxcar", "sidecar"]);

    for (const [, count] of callCounts) {
      expect(count).toBeLessThanOrEqual(1);
    }
    // `sonar` and `radar` have score 2 while the full heap of size 2 already
    // holds score-3 candidates, so `isCommon` is never invoked for them.
    expect(callCounts.get("sonar") ?? 0).toBe(0);
    expect(callCounts.get("radar") ?? 0).toBe(0);
  });
});
