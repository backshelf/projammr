import { describe, expect, it } from "bun:test";

import { matchCollectionOpPrefix, planCollectionOp } from "./collection-op";

describe("matchCollectionOpPrefix", () => {
  it("recognises add anywhere, and move only when scoped to a collection", () => {
    expect(matchCollectionOpPrefix("add low tide", { canMove: false })).toEqual(
      { verb: "add", remainder: "low tide" }
    );
    expect(matchCollectionOpPrefix("move low tide", { canMove: false })).toBe(
      null
    );
    expect(matchCollectionOpPrefix("move low tide", { canMove: true })).toEqual(
      { verb: "move", remainder: "low tide" }
    );
  });
});

describe("planCollectionOp", () => {
  it("adds directly to the target collection", () => {
    expect(
      planCollectionOp({ verb: "add", trackId: 7, trackTitle: "t" }, 3)
    ).toEqual([{ kind: "add", collectionId: 3, trackId: 7 }]);
  });

  it("moves by adding to target before removing from source so a failed add never orphans the track", () => {
    expect(
      planCollectionOp(
        { verb: "move", trackId: 7, trackTitle: "t", fromCollectionId: 2 },
        3
      )
    ).toEqual([
      { kind: "add", collectionId: 3, trackId: 7 },
      { kind: "remove", collectionId: 2, trackId: 7 },
    ]);
  });

  it("refuses a move into the same collection or without a source collection", () => {
    expect(
      planCollectionOp(
        { verb: "move", trackId: 7, trackTitle: "t", fromCollectionId: 3 },
        3
      )
    ).toBe(null);
    expect(
      planCollectionOp({ verb: "move", trackId: 7, trackTitle: "t" }, 3)
    ).toBe(null);
  });
});
