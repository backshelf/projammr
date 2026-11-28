import { describe, expect, it } from "bun:test";
import {
  type PatchCable,
  type PatchNode,
  type PatchbayLayout,
  layoutPatchbay,
} from "./patchbay";

const node = (id: string, label = id, over: Partial<PatchNode> = {}) => ({
  id,
  label,
  ...over,
});

const cable = (left: string, right: string, missing?: boolean): PatchCable =>
  missing === undefined ? { left, right } : { left, right, missing };

const ids = (nodes: PatchNode[]) => nodes.map((n) => n.id);

function crossings(layout: PatchbayLayout): number {
  let count = 0;
  for (const a of layout.cables) {
    for (const b of layout.cables) {
      if (a.left < b.left && a.right > b.right) count++;
    }
  }
  return count;
}

const groups = {
  left: [
    node("d", "Dirge"),
    node("b", "Ballad"),
    node("a", "Anthem"),
    node("c", "Coda"),
  ],
  right: [node("m", "mid.wav"), node("s", "solo.wav"), node("z", "zap.wav")],
  cables: [
    cable("a", "z"),
    cable("c", "z"),
    cable("b", "m"),
    cable("d", "m"),
    cable("d", "s"),
  ],
};

describe("layoutPatchbay", () => {
  it("folds single-use right nodes into left own-counts and empties right rail if none are shared", () => {
    const mixed = layoutPatchbay(
      [node("a"), node("b")],
      [node("x"), node("p"), node("q"), node("r")],
      [
        cable("a", "x"),
        cable("b", "x"),
        cable("a", "p"),
        cable("a", "q"),
        cable("b", "r"),
      ]
    );
    expect(ids(mixed.right)).toEqual(["x"]);
    expect(mixed.own).toEqual(
      new Map([
        ["a", 2],
        ["b", 1],
      ])
    );

    const allOwn = layoutPatchbay(
      [node("a"), node("b")],
      [node("p"), node("q"), node("r")],
      [cable("a", "p"), cable("a", "q"), cable("b", "r")]
    );
    expect(allOwn.right).toEqual([]);
    expect(allOwn.cables).toEqual([]);
    expect(allOwn.own).toEqual(
      new Map([
        ["a", 2],
        ["b", 1],
      ])
    );
  });

  it("minimizes cable crossings via barycentre sweeps and is deterministic under input permutation", () => {
    const layout = layoutPatchbay(groups.left, groups.right, groups.cables);
    expect(ids(layout.right)).toEqual(["z", "m"]);
    expect(ids(layout.left)).toEqual(["a", "c", "b", "d"]);
    expect(crossings(layout)).toBe(0);

    expect(
      layoutPatchbay(
        [...groups.left].reverse(),
        [...groups.right].reverse(),
        [...groups.cables].reverse()
      )
    ).toEqual(layout);

    const sweep = layoutPatchbay(
      [node("A", "Alpha"), node("B", "Bravo"), node("C", "Charlie")],
      [node("X", "x.wav"), node("Y", "y.wav")],
      [cable("A", "X"), cable("A", "Y"), cable("B", "Y"), cable("C", "X")]
    );
    expect(ids(sweep.left)).toEqual(["B", "A", "C"]);
    expect(crossings(sweep)).toBe(0);
  });

  it("sorts unpatched nodes after patched ones by natural label and handles empty cables", () => {
    const layout = layoutPatchbay(
      [node("q", "Quiet"), node("a", "Anthem"), node("b", "Ballad")],
      [node("n2", "set 10.wav"), node("n1", "set 2.wav"), node("x", "x.wav")],
      [cable("b", "x"), cable("a", "x")]
    );
    expect(ids(layout.left)).toEqual(["a", "b", "q"]);
    expect(ids(layout.right)).toEqual(["x", "n1", "n2"]);

    const empty = layoutPatchbay([node("a"), node("b")], [node("x")], []);
    expect(ids(empty.left)).toEqual(["a", "b"]);
    expect(ids(empty.right)).toEqual(["x"]);
    expect(empty.cables).toEqual([]);
  });

  it("truncates rails after ordering, dropping cut cables and own counts", () => {
    const layout = layoutPatchbay(groups.left, groups.right, groups.cables, {
      maxLeft: 3,
      maxRight: 1,
    });
    expect(ids(layout.left)).toEqual(["a", "c", "b"]);
    expect(ids(layout.right)).toEqual(["z"]);
    expect(layout.moreLeft).toBe(1);
    expect(layout.moreRight).toBe(1);
    expect(layout.cables).toEqual([
      { left: 0, right: 0, missing: false },
      { left: 1, right: 0, missing: false },
    ]);
    expect(layout.own.size).toBe(0);
  });

  it("marks missing-node cables, merges duplicates, and drops cables referencing unknown nodes", () => {
    const layout = layoutPatchbay(
      [node("a"), node("b")],
      [node("gone", "gone.wav", { missing: true }), node("x")],
      [
        cable("a", "gone"),
        cable("b", "gone"),
        cable("a", "x"),
        cable("b", "x", true),
        cable("b", "x"),
        cable("ghost", "x"),
        cable("a", "nope"),
      ]
    );
    const byPair = (l: string, r: string) =>
      layout.cables.find(
        (c) => layout.left[c.left]?.id === l && layout.right[c.right]?.id === r
      );
    expect(layout.cables).toHaveLength(4);
    expect(byPair("a", "gone")?.missing).toBe(true);
    expect(byPair("a", "x")?.missing).toBe(false);
    expect(byPair("b", "x")?.missing).toBe(true);
  });
});
