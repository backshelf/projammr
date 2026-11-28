import { describe, expect, it } from "bun:test";
import { updateAvailability } from "./update-availability";

describe("updateAvailability", () => {
  it("reports no update when disabled, unreachable, or matching after v-prefix normalization", () => {
    expect(updateAvailability(false, "0.0.1", "v0.0.2")).toEqual({
      checked: false,
    });
    expect(updateAvailability(true, "0.0.1", null)).toEqual({
      checked: true,
      available: false,
    });
    expect(updateAvailability(true, "0.0.1", "v0.0.1")).toEqual({
      checked: true,
      available: false,
    });
  });

  it("reports the latest tag once it differs from the running version", () => {
    expect(updateAvailability(true, "0.0.1", "v0.0.2")).toEqual({
      checked: true,
      available: true,
      latest: "v0.0.2",
    });
  });
});
