import type { Synset } from "wordpos";
import { describe, expect, it } from "bun:test";
import {
  loadThesaurus,
  parseIndexLemmas,
  toSynonymResult,
} from "./thesaurus.js";

const INDEX_FIXTURE = `  1 This software and database is being provided to you, the LICENSEE, by
  2 Princeton University under the following license.
bar n 1 1 @ 1 1 02796623
car n 5 3 @ ~ %p 5 4 02961779
ice_cream n 1 2 @ ~ 1 0 07615190
star n 8 5 @ ~ %p + ; 8 5 09444783
`;

const synset = (pos: string, def: string, synonyms: string[]): Synset => ({
  pos,
  def,
  synonyms,
});

describe("thesaurus", () => {
  it("parses single-word lemmas from WordNet index files while skipping headers and multi-word entries", () => {
    expect([...parseIndexLemmas(INDEX_FIXTURE)]).toEqual([
      "bar",
      "car",
      "star",
    ]);
    expect(parseIndexLemmas("  1 licence text  \n").size).toBe(0);
  });

  it("drops the query word and empty senses, formats multi-word lemmas and parts of speech, and caps across senses", () => {
    const result = toSynonymResult(
      "car",
      [
        synset("n", "self only", ["car"]),
        synset("n", "a motor vehicle  ", [
          "car",
          "auto",
          "automobile",
          "motorcar",
        ]),
        synset("v", "to travel by rail", ["car", "railway_car", "railcar"]),
      ],
      4
    );

    expect(result.senses).toEqual([
      {
        pos: "noun",
        definition: "a motor vehicle",
        words: ["auto", "automobile", "motorcar"],
      },
      {
        pos: "verb",
        definition: "to travel by rail",
        words: ["railway car"],
      },
    ]);
  });

  it("loads WordNet for synonym lookup and distinguishes common dictionary words from proper names", async () => {
    const { lookupSynonyms, isCommon, lemmas } = await loadThesaurus();

    const hit = await lookupSynonyms("car", 20);
    expect(hit.senses.flatMap((s) => s.words)).toContain("automobile");
    expect(hit.senses.flatMap((s) => s.words)).not.toContain("car");
    expect((await lookupSynonyms("zzzznotaword", 20)).senses).toEqual([]);

    expect(lemmas.size).toBeGreaterThan(80_000);
    expect(isCommon("Guitar")).toBe(true);
    expect(isCommon("almanzar")).toBe(false);
  });
});
