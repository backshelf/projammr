import { describe, expect, it } from "bun:test";
import { pageQueryOf } from "@/entities/session/api";
import { parseTableQuery, type TableSearchParams } from "@/lib/table-params";

const FULL_VIEW: TableSearchParams = {
  q: "loud",
  sort: "title.asc",
  group: "status",
  priority: "14",
  daw: "ableton",
  track: 2,
};

describe("session pageQueryOf", () => {
  it("overrides the URL track filter and includes archived sessions when scoped to a track", () => {
    const scoped = pageQueryOf(FULL_VIEW, {
      trackId: 9,
      tracks: [],
      daws: [],
      machines: [],
    });
    expect(scoped.track).toBe(9);
    expect(scoped.archived).toBe("include");

    const unscoped = pageQueryOf(FULL_VIEW);
    expect(unscoped.track).toBe(2);
    expect(unscoped.archived).toBeUndefined();
  });

  it("drops malformed DAW ids and invalid inDit values that the server would refuse", () => {
    expect(
      pageQueryOf({ ...FULL_VIEW, daw: "Ableton Live" }).daw
    ).toBeUndefined();
    expect(
      pageQueryOf(parseTableQuery({ inDit: "maybe" })).inDit
    ).toBeUndefined();
    expect(pageQueryOf({ inDit: "false" }).inDit).toBe("false");
  });
});
