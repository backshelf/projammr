import { describe, expect, it } from "bun:test";
import {
  confirmPolicy,
  DEFAULT_FEEDBACK,
  DELETE_KINDS,
  type FeedbackPolicy,
  leadingOnPhone,
  shownSections,
} from "./shell";

describe("confirmPolicy", () => {
  it("asks before every kind of delete by default and for any kind omitted from the map", () => {
    for (const kind of DELETE_KINDS) {
      expect(confirmPolicy(kind, DEFAULT_FEEDBACK)).toBe(true);
    }
    const withoutComment = Object.fromEntries(
      Object.entries(DEFAULT_FEEDBACK.confirmDeletes).filter(
        ([kind]) => kind !== "comment"
      )
    );
    expect(
      confirmPolicy("comment", {
        ...DEFAULT_FEEDBACK,
        confirmDeletes: withoutComment,
      } as FeedbackPolicy)
    ).toBe(true);
  });

  it("skips confirmation only for a kind explicitly switched off", () => {
    const feedback: FeedbackPolicy = {
      ...DEFAULT_FEEDBACK,
      confirmDeletes: { ...DEFAULT_FEEDBACK.confirmDeletes, status: false },
    };

    expect(confirmPolicy("status", feedback)).toBe(false);
    expect(confirmPolicy("label", feedback)).toBe(true);
  });
});

describe("shownSections", () => {
  it("drops hidden entries, preserves order, deduplicates by first occurrence, and keeps extra fields", () => {
    expect(
      shownSections([
        { id: "b", shown: true, collapsed: true },
        { id: "a", shown: false, collapsed: false },
        { id: "c", shown: true, collapsed: false },
        { id: "b", shown: false, collapsed: false },
      ])
    ).toEqual([
      { id: "b", shown: true, collapsed: true },
      { id: "c", shown: true, collapsed: false },
    ]);
  });
});

describe("leadingOnPhone", () => {
  const shipped = ["overview", "tracks", "comments"] as const;
  const sections = (...ids: (typeof shipped)[number][]) =>
    ids.map((id) => ({ id, shown: id !== "comments" }));

  it("puts the lead first in the shipped order, hidden sections as they were", () => {
    expect(leadingOnPhone(sections(...shipped), shipped, "tracks")).toEqual(
      sections("tracks", "overview", "comments")
    );
  });

  it("leaves an order the viewer arranged alone", () => {
    const arranged = sections("comments", "overview", "tracks");
    expect(leadingOnPhone(arranged, shipped, "tracks")).toEqual(arranged);
  });
});
