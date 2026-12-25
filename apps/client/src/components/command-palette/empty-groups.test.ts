import { describe, expect, it } from "bun:test";
import { DEFAULT_SHELL } from "@/lib/policies/shell";
import { emptyQueryGroups } from "./empty-groups";

const full = {
  pinned: 1,
  actions: 4,
  "recent-tracks": 5,
  "recent-sessions": 2,
  collections: 3,
  typed: 5,
};

describe("emptyQueryGroups", () => {
  it("preserves policy order, deduplicates repeated ids, and omits empty groups", () => {
    expect(emptyQueryGroups(DEFAULT_SHELL.paletteEmptyGroups, full)).toEqual({
      groups: [
        "pinned",
        "recent-tracks",
        "recent-sessions",
        "collections",
        "typed",
        "actions",
      ],
      none: false,
    });
    expect(
      emptyQueryGroups(["recent-sessions", "actions", "recent-sessions"], full)
        .groups
    ).toEqual(["recent-sessions", "actions"]);
    expect(
      emptyQueryGroups(DEFAULT_SHELL.paletteEmptyGroups, {
        ...full,
        "recent-tracks": 0,
      }).groups
    ).toEqual(["pinned", "recent-sessions", "collections", "typed", "actions"]);
  });

  it("marks none when every listed group is empty or no groups are configured", () => {
    expect(
      emptyQueryGroups(["recent-tracks"], { ...full, "recent-tracks": 0 }).none
    ).toBe(true);
    expect(emptyQueryGroups([], full).none).toBe(true);
  });
});
