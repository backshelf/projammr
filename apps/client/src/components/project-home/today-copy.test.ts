import { describe, expect, it } from "bun:test";
import { newSinceLabel, todaySentence, versionsLabel } from "./today-copy";

describe("the home's copy", () => {
  it("counts from the last visit, or on a first one from the project's window", () => {
    expect(newSinceLabel({ sinceLastVisit: true }, 168)).toBe(
      "since your last visit"
    );
    expect(newSinceLabel({ sinceLastVisit: false }, 168)).toBe(
      "in the last 7 days"
    );
    expect(newSinceLabel(null, 24)).toBe("since yesterday");
  });

  it("names a track's new versions as a range, a list or one", () => {
    expect(versionsLabel([4, 3])).toBe("v3–v4");
    expect(versionsLabel([1])).toBe("v1");
    expect(versionsLabel([2, 5])).toBe("v2, v5");
  });

  it("says only what there is to say", () => {
    const none = {
      versions: 0,
      comments: 0,
      saves: 0,
      running: 0,
      quiet: 0,
      since: "since your last visit",
    };
    expect(todaySentence(none)).toBe("nothing new since your last visit");
    expect(todaySentence({ ...none, versions: 3, comments: 1, saves: 5 })).toBe(
      "3 new versions, 1 new comment and 5 saves since your last visit"
    );
    expect(todaySentence({ ...none, comments: 2, quiet: 4 })).toBe(
      "2 new comments since your last visit · 4 tracks gone quiet"
    );
  });
});
