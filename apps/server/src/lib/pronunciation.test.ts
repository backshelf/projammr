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
});
