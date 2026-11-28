import { describe, expect, it } from "bun:test";
import { pageQueryOf } from "@/entities/track/api";
import type { TableSearchParams } from "@/lib/table-params";
import { TRACK_FILTER_PARAMS } from "@workspace/api/lib/enums";

const FULL_VIEW: TableSearchParams = {
  q: "loud",
  sort: "title.asc",
  group: "status",
  status: 1,
  priority: "14",
  collection: 2,
  relation: "remix",
  label: 3,
  artist: "Someone",
  explicit: "true",
  cf_12: "3..9",
};

describe("track pageQueryOf", () => {
  it("forwards every filter the tracks API declares alongside custom fields", () => {
    const query = pageQueryOf(FULL_VIEW) as Record<string, unknown>;
    for (const param of TRACK_FILTER_PARAMS) {
      expect(query[param]).toBe(FULL_VIEW[param]);
    }
    expect(query.cf_12).toBe("3..9");
  });

  it("overrides the URL collection filter when scoped to a collection", () => {
    expect(
      pageQueryOf(FULL_VIEW, { collectionId: 9, collections: [] }).collection
    ).toBe(9);
    expect(pageQueryOf(FULL_VIEW).collection).toBe(2);
  });
});
