import { describe, expect, it } from "bun:test";

import {
  dropOverruledLayouts,
  forgetLayout,
  lastLayoutOf,
  rememberLayout,
} from "./table-layout";

describe("remembered table layouts", () => {
  it("keeps the layout and the list-or-board choice apart, per project and table", () => {
    let layouts = rememberLayout({}, 1, "track", { view: "board" });
    layouts = rememberLayout(layouts, 1, "track", {
      layout: "sort=title.asc&w=title%3A240",
    });
    layouts = rememberLayout(layouts, 1, "collectionTracks", { layout: "" });

    expect(lastLayoutOf(layouts, 1, "track")).toEqual({
      layout: "sort=title.asc&w=title%3A240",
      sort: "title.asc",
      view: "board",
    });
    // Cleared is a choice too, and not the same as never touched.
    expect(lastLayoutOf(layouts, 1, "collectionTracks")).toEqual({
      layout: "",
      sort: undefined,
      view: undefined,
    });
    expect(lastLayoutOf(layouts, 2, "track")).toBeUndefined();

    expect(forgetLayout(layouts, "track", 1)).toEqual({
      "1": { collectionTracks: "" },
    });
  });

  it("drops the layouts a newly chosen default overrules, in every project", () => {
    const layouts = {
      "1": { track: "sort=title.asc", session: "sort=name.asc" },
      "2": { track: "" },
    };
    expect(
      dropOverruledLayouts({ "tables.trackSort": "bpm.desc" }, layouts)
    ).toEqual({
      "tables.trackSort": "bpm.desc",
      "tables.lastLayouts": { "1": { session: "sort=name.asc" } },
    });
    const patch = { "tables.rowsPerLoad": 100 };
    expect(dropOverruledLayouts(patch, layouts)).toBe(patch);
  });
});
