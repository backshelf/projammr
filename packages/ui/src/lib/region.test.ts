import { regionDefaults } from "@workspace/ui/lib/region";
import { describe, expect, it } from "bun:test";

describe("regionDefaults", () => {
  it("keeps the clock and week of the locale's region", () => {
    expect(regionDefaults("en-US")).toEqual({ clock: "12h", weekStart: 0 });
    expect(regionDefaults("en-GB")).toEqual({ clock: "24h", weekStart: 1 });
    expect(regionDefaults("de-DE")).toEqual({ clock: "24h", weekStart: 1 });
    expect(regionDefaults("ar-EG")).toEqual({ clock: "12h", weekStart: 6 });
  });

  it("reads a bare language as where it is mostly spoken", () => {
    expect(regionDefaults("en")).toEqual(regionDefaults("en-US"));
    expect(regionDefaults("de")).toEqual(regionDefaults("de-DE"));
  });
});
