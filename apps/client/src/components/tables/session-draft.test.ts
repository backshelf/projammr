import { describe, expect, it } from "bun:test";

import { sessionFromDraft } from "./session-draft";

describe("sessionFromDraft", () => {
  it("assigns the page trackId by default, letting a seeded trackId override it", () => {
    expect(
      sessionFromDraft({ name: "Main mix", priority: 11, trackId: null }, 7, 42)
        .trackId
    ).toBe(42);

    expect(
      sessionFromDraft({ name: "Main mix", priority: 14, trackId: "9" }, 7, 42)
    ).toEqual({
      name: "Main mix",
      daw: "manual",
      dawName: undefined,
      priorityId: 14,
      trackId: 9,
      projectId: 7,
    });
  });

  it("omits unset priority and track ids, and defaults daw to manual unless seeded", () => {
    const bare = sessionFromDraft(
      { name: "Sketch", priority: null, trackId: null },
      7
    );
    expect(bare.trackId).toBeUndefined();
    expect(bare.priorityId).toBeUndefined();
    expect(bare.daw).toBe("manual");

    const seeded = sessionFromDraft(
      { name: "Bounce", daw: "ableton", dawName: "Cubase", trackId: null },
      7
    );
    expect(seeded.daw).toBe("ableton");
    expect(seeded.dawName).toBe("Cubase");
  });
});
