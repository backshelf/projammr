import { describe, expect, it } from "bun:test";
import { completeArrangedList } from "./options.js";

const DEFAULTS = [
  { id: "a", shown: true, collapsed: false },
  { id: "b", shown: true, collapsed: false },
  { id: "c", shown: true, collapsed: false },
];

describe("completeArrangedList", () => {
  it("preserves stored ordering and appends missing defaults in default order", () => {
    const full = [
      { id: "c", shown: false, collapsed: true },
      { id: "a", shown: true, collapsed: false },
      { id: "b", shown: true, collapsed: true },
    ];
    expect(completeArrangedList(full, DEFAULTS)).toEqual(full);
    expect(completeArrangedList([], DEFAULTS)).toEqual(DEFAULTS);

    expect(
      completeArrangedList(
        [{ id: "b", shown: false, collapsed: true }],
        DEFAULTS
      )
    ).toEqual([
      { id: "b", shown: false, collapsed: true },
      { id: "a", shown: true, collapsed: false },
      { id: "c", shown: true, collapsed: false },
    ]);
  });

  it("drops unknown and duplicate stored ids, keeping the first occurrence", () => {
    const result = completeArrangedList(
      [
        { id: "gone", shown: true, collapsed: false },
        { id: "b", shown: false, collapsed: false },
        { id: "b", shown: true, collapsed: true },
      ],
      DEFAULTS
    );
    expect(result.map((row) => row.id)).toEqual(["b", "a", "c"]);
    expect(result[0]).toEqual({ id: "b", shown: false, collapsed: false });
  });
});
