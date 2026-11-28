import { describe, expect, it } from "bun:test";

import { nextCursor } from "./row-cursor";

const rows = ["4", "9", "2"];
const noMore = { hasMore: false };
const hasMore = { hasMore: true };

describe("nextCursor", () => {
  it("steps through rows, wrapping at ends only when all rows are loaded", () => {
    expect(nextCursor(rows, "4", 1, noMore)).toBe("9");
    expect(nextCursor(rows, "2", -1, noMore)).toBe("9");
    expect(nextCursor(rows, "2", 1, noMore)).toBe("4");
    expect(nextCursor(rows, "4", -1, noMore)).toBe("2");
  });

  it("requests a load past the end and stays put at the start while more rows exist", () => {
    expect(nextCursor(rows, "2", 1, hasMore)).toEqual({ load: 3 });
    expect(nextCursor(rows, "4", -1, hasMore)).toBe("4");
  });

  it("enters from top/bottom when cursor is unset or stale, and handles empty or single-row lists", () => {
    expect(nextCursor(rows, null, 1, noMore)).toBe("4");
    expect(nextCursor(rows, null, -1, noMore)).toBe("2");
    expect(nextCursor(rows, "7", 1, noMore)).toBe("4");
    expect(nextCursor(["5"], "5", 1, noMore)).toBe("5");
    expect(nextCursor([], "4", 1, noMore)).toBeNull();
  });

  it("clamps multi-row counts at ends instead of wrapping, and loads past the window when hasMore", () => {
    const five = ["a", "b", "c", "d", "e"];
    expect(nextCursor(five, "a", 1, noMore, 3)).toBe("d");
    expect(nextCursor(five, "e", -1, noMore, 3)).toBe("b");
    expect(nextCursor(five, "e", 1, noMore, 1)).toBe("a");
    expect(nextCursor(five, "d", 1, noMore, 4)).toBe("e");
    expect(nextCursor(five, "b", -1, hasMore, 4)).toBe("a");
    expect(nextCursor(five, "d", 1, hasMore, 4)).toEqual({ load: 7 });
    expect(nextCursor(five, null, 1, noMore, 3)).toBe("c");
    expect(nextCursor(five, null, 1, hasMore, 9)).toEqual({ load: 8 });
  });
});
