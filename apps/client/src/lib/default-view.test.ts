import { describe, expect, it } from "bun:test";
import {
  BUILT_IN_VIEW_QUERY,
  defaultViewQuery,
  hasViewParams,
  unshowableBoardQuery,
} from "./default-view";

describe("unshowableBoardQuery", () => {
  it("rewrites an unshowable board to list, preserving params and preventing redirect loops", () => {
    const query = unshowableBoardQuery(
      { view: "board", q: "demo", tag: ["1", "2"] },
      false
    )!;
    const params = new URLSearchParams(query);
    expect(params.getAll("tag")).toEqual(["1", "2"]);
    expect(params.get("q")).toBe("demo");
    expect(params.get("view")).toBe("list");

    const target = Object.fromEntries(params);
    expect(hasViewParams(target)).toBe(true);
    expect(unshowableBoardQuery(target, false)).toBeUndefined();
  });

  it("leaves showable boards and non-board views untouched", () => {
    expect(unshowableBoardQuery({ view: "board" }, true)).toBeUndefined();
    expect(unshowableBoardQuery({ view: "list" }, false)).toBeUndefined();
    expect(unshowableBoardQuery({}, false)).toBeUndefined();
  });
});

describe("hasViewParams", () => {
  it("ignores empty, bare peek, and blank params", () => {
    expect(hasViewParams({})).toBe(false);
    expect(hasViewParams({ peek: "5" })).toBe(false);
    expect(hasViewParams({ q: "" })).toBe(false);
    expect(hasViewParams({ q: ["", "x"] })).toBe(false);
  });

  it("recognises display, archived, declared filter, and custom field params", () => {
    for (const key of [
      "q",
      "sort",
      "cols",
      "order",
      "w",
      "group",
      "view",
      "archived",
      "status",
      "cf_12",
    ]) {
      expect(hasViewParams({ [key]: "x" })).toBe(true);
    }
    expect(hasViewParams({ q: ["x", ""] })).toBe(true);
  });
});

describe("defaultViewQuery", () => {
  it("narrows to view vocabulary, sets the requested view, and is idempotent", () => {
    expect(defaultViewQuery("", "list")).toBe(BUILT_IN_VIEW_QUERY);
    expect(defaultViewQuery("q=drums&page=3&bogus=1", "list")).toBe(
      "q=drums&view=list"
    );
    expect(defaultViewQuery("view=board&sort=title.asc", "list")).toBe(
      "sort=title.asc&view=list"
    );

    const once = defaultViewQuery("q=drums&sort=title.asc", "board");
    expect(defaultViewQuery(once, "board")).toBe(once);
  });
});
