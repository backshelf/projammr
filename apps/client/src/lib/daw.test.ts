import { describe, expect, it } from "bun:test";
import { dawLabel, dawNameOf } from "./daw";

const live = { daw: "ableton", dawName: "Ableton Live" };

describe("dawLabel", () => {
  it.each([
    ["12.2.1", "Ableton Live 12.2.1"],
    ["Live 12", "Ableton Live 12"],
    ["Ableton Live 12.2.1", "Ableton Live 12.2.1"],
    [null, "Ableton Live"],
  ])("names the DAW once for a version spelled %p", (version, label) => {
    expect(dawLabel(live, version)).toBe(label);
  });

  it("says a set nobody named a DAW for was added by hand", () => {
    expect(dawNameOf({ daw: "manual", dawName: null })).toBe("Added by hand");
    expect(dawNameOf({ daw: "manual", dawName: "Logic Pro" })).toBe(
      "Logic Pro"
    );
    expect(dawNameOf({ daw: "reaper", dawName: null })).toBe("reaper");
  });
});
