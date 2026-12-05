import type { ListCollection } from "@workspace/api/api";
import { describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));

const { COLLECTION_CARD_FIELDS, collectionTable } = await import("./table");

describe("collectionTable mobile cards", () => {
  it("does not duplicate track count in COLLECTION_CARD_FIELDS alongside toPeekRow().subtitle", () => {
    const row = {
      id: 1,
      title: "Demo EP",
      image: null,
      releaseDate: null,
      upc: null,
      priority: { id: 1, name: "Normal", rank: 1, colour: null },
      status: null,
      tracks: Array.from({ length: 7 }, (_, i) => ({
        id: i + 1,
        title: `Track ${i + 1}`,
      })),
      labels: [],
    } as unknown as ListCollection;

    const peek = collectionTable.toPeekRow(row);
    expect(peek.subtitle).toBe("7 tracks");
    expect(COLLECTION_CARD_FIELDS).not.toContain("tracks");
    expect(COLLECTION_CARD_FIELDS).toEqual(["releaseDate"]);
  });
});
