import { describe, expect, it } from "bun:test";
import { SESSION_ACTIVITY_IGNORED_FIELDS } from "../../entities/session/queries.js";
import { diffFields } from "./activity.js";

describe("diffFields", () => {
  it("reports changed, filled, cleared, and moved jsonb fields while ignoring equal values, timestamps, id, and absent keys", () => {
    const sameLinks = [{ name: "Drive", url: "https://drive.test" }];
    const nextLinks = [{ name: "Drive", url: "https://drive.test/v2" }];

    expect(
      diffFields(
        {
          id: 1,
          createdAt: "2026-01-01",
          updatedAt: "2026-01-01",
          title: "Before",
          artists: ["A"],
          bpm: "120",
          untouched: "gone-from-after",
          links: sameLinks,
        },
        {
          id: 2,
          createdAt: "2026-02-02",
          updatedAt: "2026-02-02",
          title: "After",
          artists: ["A"],
          bpm: null,
          key: "C",
          links: nextLinks,
        }
      )
    ).toEqual({
      title: { from: "Before", to: "After" },
      bpm: { from: "120", to: null },
      key: { from: null, to: "C" },
      links: { from: sameLinks, to: nextLinks },
    });

    expect(diffFields({ links: sameLinks }, { links: [...sameLinks] })).toEqual(
      {}
    );
  });

  it("ignores generated notesText and session machine-written fields", () => {
    // `notesText` derives from `notes`, and recording it would leak the note body.
    expect(
      diffFields(
        { title: "Before", notes: [{ type: "paragraph" }], notesText: "old" },
        { title: "After", notes: [{ type: "paragraph" }], notesText: "new" }
      )
    ).toEqual({ title: { from: "Before", to: "After" } });

    expect(
      diffFields(
        {
          tempo: 120,
          fingerprint: "1024:abc",
          localFileUpdatedAt: "2026-01-01T00:00:00.000Z",
        },
        {
          tempo: 128,
          fingerprint: "1024:def",
          localFileUpdatedAt: "2026-01-02T00:00:00.000Z",
        },
        SESSION_ACTIVITY_IGNORED_FIELDS
      )
    ).toEqual({ tempo: { from: 120, to: 128 } });

    expect(
      diffFields(
        {
          fingerprint: "1024:abc",
          localFileUpdatedAt: "2026-01-01T00:00:00.000Z",
        },
        {
          fingerprint: "1024:def",
          localFileUpdatedAt: "2026-01-02T00:00:00.000Z",
        },
        SESSION_ACTIVITY_IGNORED_FIELDS
      )
    ).toEqual({});
  });
});
