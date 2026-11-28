import { describe, expect, it } from "bun:test";
import {
  adjacencyOf,
  fitOf,
  litOf,
  matchesOf,
  type ConstellationData,
  type ConstellationNode,
} from "./constellation";

const node = (
  id: string,
  shape: ConstellationNode["shape"],
  extra: Partial<ConstellationNode> = {}
): ConstellationNode => ({
  id,
  label: id,
  count: "",
  shape,
  x: 0,
  y: 0,
  size: 3,
  ...extra,
});

const DATA: ConstellationData = {
  nodes: [
    node("set:a", "circle", { label: "Invented Set A" }),
    node("set:b", "circle", { label: "Invented Set B", meta: "Harbour" }),
    node("item:verb", "square", { label: "Glasshall Verb", meta: "Nimbus" }),
    node("item:comp", "square", { label: "Compressor", meta: "Built-in" }),
  ],
  edges: [
    [0, 2, 0.5, 1],
    [1, 2, 0.5, 2],
    [1, 3, 1, 1],
  ],
  key: "k",
};

describe("constellation model", () => {
  it("computes adjacency lists and case-insensitive label/meta search matches", () => {
    const adjacency = adjacencyOf(DATA);
    expect(adjacency.neighbours).toEqual([[2], [2, 3], [0, 1], [1]]);
    expect(adjacency.edges).toEqual([[0], [1, 2], [0, 1], [2]]);

    expect(matchesOf(DATA.nodes, "VERB")).toEqual([2]);
    expect(matchesOf(DATA.nodes, "harbour")).toEqual([1]);
    expect(matchesOf(DATA.nodes, "invented set")).toEqual([0, 1]);
    expect(matchesOf(DATA.nodes, "   ")).toEqual([]);
  });

  it("litOf prioritizes held node + neighbours/edges over search matches, and returns null when idle", () => {
    const adjacency = adjacencyOf(DATA);
    const held = litOf(adjacency, 1, [0]);
    expect(held?.held).toBe(1);
    expect([...(held?.nodes ?? [])].sort()).toEqual([1, 2, 3]);
    expect([...(held?.edges ?? [])].sort()).toEqual([1, 2]);

    const matched = litOf(adjacency, null, [3]);
    expect(matched?.held).toBeNull();
    expect([...(matched?.nodes ?? [])]).toEqual([3]);
    expect(matched?.edges.size).toBe(0);

    expect(litOf(adjacency, null, [])).toBeNull();
  });

  it("fitOf frames points with 3/4 fill, clamps zoom ratio to [floor, 1], and defaults on empty", () => {
    const fit = fitOf(
      [
        { x: 0.2, y: 0.4 },
        { x: 0.5, y: 0.5 },
      ],
      0.05
    );
    expect(fit.x).toBeCloseTo(0.35);
    expect(fit.y).toBeCloseTo(0.45);
    expect(fit.ratio).toBeCloseTo(0.4);

    expect(fitOf([{ x: 0.3, y: 0.3 }], 0.2).ratio).toBe(0.2);
    expect(
      fitOf(
        [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
        0.2
      ).ratio
    ).toBe(1);
    expect(fitOf([], 0.2)).toEqual({ x: 0.5, y: 0.5, ratio: 1 });
  });
});
