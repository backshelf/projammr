import { describe, expect, it } from "bun:test";

import { listsByPlace, movedRows } from "./row-order";

const row = (id: number, trackNumber: number | null) => ({ id, trackNumber });
const order = (rows: { id: number; trackNumber: number | null }[]) =>
  rows.map(({ id, trackNumber }) => [id, trackNumber]);

describe("movedRows", () => {
  it("numbers an unnumbered list from the order it shows, wherever a row moves", () => {
    const rows = [1, 2, 3, 4].map((id) => row(id, null));

    expect(order(movedRows(rows, 2, 3, "trackNumber"))).toEqual([
      [1, 1],
      [3, 2],
      [2, 3],
      [4, 4],
    ]);
    expect(order(movedRows(rows, 4, 1, "trackNumber"))).toEqual([
      [4, 1],
      [1, 2],
      [2, 3],
      [3, 4],
    ]);
  });

  it("reads the order from the numbers, and leaves the rows alone for an unknown id", () => {
    const rows = [row(3, null), row(2, 2), row(1, 1)];

    expect(order(movedRows(rows, 1, 2, "trackNumber"))).toEqual([
      [2, 1],
      [1, 2],
      [3, 3],
    ]);
    expect(movedRows(rows, 9, 1, "trackNumber")).toBe(rows);
  });
});

describe("listsByPlace", () => {
  it("holds for the server's order and the place column going up, and nothing else", () => {
    expect(listsByPlace([], "trackNumber", false)).toBe(true);
    expect(
      listsByPlace([{ id: "trackNumber", desc: false }], "trackNumber", false)
    ).toBe(true);
    expect(
      listsByPlace([{ id: "trackNumber", desc: true }], "trackNumber", false)
    ).toBe(false);
    expect(
      listsByPlace([{ id: "title", desc: false }], "trackNumber", false)
    ).toBe(false);
    expect(listsByPlace([], "trackNumber", true)).toBe(false);
  });
});
