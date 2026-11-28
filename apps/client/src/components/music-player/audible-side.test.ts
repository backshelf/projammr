import { describe, expect, it } from "bun:test";
import { audibleSide, comparedSide } from "./audible-side";

describe("audible-side", () => {
  it("routes metering to the active compare side when ready, mix when Lab runs, else side a", () => {
    expect(audibleSide({ active: "b", phase: "ready" }, true)).toBe("b");
    expect(audibleSide({ active: "a", phase: "ready" }, true)).toBe("a");
    expect(audibleSide(null, true)).toBe("mix");
    expect(audibleSide({ active: "a", phase: "preparing" }, true)).toBe("mix");
    expect(audibleSide(null, false)).toBe("a");
    expect(audibleSide({ active: "a", phase: "preparing" }, false)).toBe("a");
  });

  it("returns the unheard compare side only while comparison is ready", () => {
    expect(comparedSide({ active: "a", phase: "ready" })).toBe("b");
    expect(comparedSide({ active: "b", phase: "ready" })).toBe("a");
    expect(comparedSide({ active: "a", phase: "preparing" })).toBeNull();
    expect(comparedSide(null)).toBeNull();
  });
});
