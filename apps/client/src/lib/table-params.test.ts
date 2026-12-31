import { describe, expect, it } from "bun:test";
import {
  COLLECTION_FILTER_PARAMS,
  SESSION_FILTER_PARAMS,
  TRACK_FILTER_PARAMS,
} from "@workspace/api/lib/enums";

import {
  FILTER_PARAM_NAMES,
  filterViewQuery,
  parsePageParam,
  parseTableQuery,
  withFilters,
} from "./table-params";

describe("table-params", () => {
  it("recognises every filter declared by the API enums", () => {
    for (const param of [
      ...TRACK_FILTER_PARAMS,
      ...COLLECTION_FILTER_PARAMS,
      ...SESSION_FILTER_PARAMS,
    ]) {
      expect(FILTER_PARAM_NAMES).toContain(param);
    }
  });

  it("parses valid filter/view values and drops values the server would refuse", () => {
    expect(
      parseTableQuery({
        explicit: "true",
        openComments: "true",
        unassigned: "false",
        priority: "3,7",
        view: "board",
        cf_12: "3..9",
      })
    ).toMatchObject({
      explicit: "true",
      openComments: "true",
      unassigned: "false",
      priority: "3,7",
      view: "board",
      cf_12: "3..9",
    });

    const bad = parseTableQuery({
      explicit: "maybe",
      openComments: "4",
      unassigned: "sometimes",
      priority: "High",
      status: "todo",
      label: "1.5",
      collection: "",
      view: "calendar",
    });
    expect(bad.explicit).toBeUndefined();
    expect(bad.openComments).toBeUndefined();
    expect(bad.unassigned).toBeUndefined();
    expect(bad.priority).toBeUndefined();
    expect(bad.status).toBeUndefined();
    expect(bad.label).toBeUndefined();
    expect(bad.collection).toBeUndefined();
    expect(bad.view).toBeUndefined();
  });

  it("reads a several-status filter, and a missing filter only as missing", () => {
    expect(
      parseTableQuery({
        status: "3,7",
        hasLyrics: "false",
        uncollected: "true",
      })
    ).toMatchObject({
      status: "3,7",
      hasLyrics: "false",
      uncollected: "true",
    });
    expect(parseTableQuery({ hasImage: "true" }).hasImage).toBeUndefined();
  });

  it("parsePageParam returns positive integers and falls back to page 1 otherwise", () => {
    expect(parsePageParam({ page: "3" })).toBe(3);
    expect(parsePageParam({ page: ["2", "5"] })).toBe(2);
    for (const raw of [undefined, "0", "-2", "1.5", "two"]) {
      expect(parsePageParam({ page: raw })).toBe(1);
    }
  });

  it("filterViewQuery keeps valid filters and ordered cf_ keys while stripping page, peek, view, and malformed cf_ keys", () => {
    expect(
      filterViewQuery(
        "cf_12=1..&status=2&cf_9=x&cf_=y&cf_a=z&explicit=false&priority=3,7&page=2&peek=9&view=board"
      )
    ).toBe("status=2&priority=3%2C7&explicit=false&cf_9=x&cf_12=1..");

    const saved = filterViewQuery("priority=14&page=3&status=2");
    expect(
      parseTableQuery(Object.fromEntries(new URLSearchParams(saved)))
    ).toMatchObject({ priority: "14", status: "2" });
  });

  it("withFilters encodes filters for round-trip parsing and leaves empty hrefs bare", () => {
    const href = withFilters("/project/3/track/all", {
      artist: "Ada Vale & The Hollows",
      label: 7,
      cf_7: "abc123",
    });
    const query = new URLSearchParams(href.split("?")[1]);
    expect(parseTableQuery(Object.fromEntries(query))).toMatchObject({
      artist: "Ada Vale & The Hollows",
      label: 7,
      cf_7: "abc123",
    });
    expect(withFilters("/project/3/track/all", {})).toBe(
      "/project/3/track/all"
    );
  });
});
