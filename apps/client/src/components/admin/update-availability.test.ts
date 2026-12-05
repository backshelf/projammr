import { describe, expect, it } from "bun:test";
import { updateAvailability } from "./update-availability";

describe("updateAvailability", () => {
  it("distinguishes disabled, loading, unreachable, up-to-date, and semver-newer releases", () => {
    expect(updateAvailability(false, "0.0.1", "v0.0.2")).toEqual({
      checked: false,
    });
    expect(updateAvailability(true, "0.0.1", null, "loading")).toEqual({
      checked: true,
      state: "loading",
      available: false,
    });
    expect(updateAvailability(true, "0.0.1", null, "error")).toEqual({
      checked: true,
      state: "unavailable",
      available: false,
    });
    expect(updateAvailability(true, "0.0.1", null)).toEqual({
      checked: true,
      state: "unavailable",
      available: false,
    });
    expect(updateAvailability(true, "0.0.1", "v0.0.1", "ready")).toEqual({
      checked: true,
      state: "up-to-date",
      available: false,
    });
    // Running a newer local/dev build than the latest published release is up to date.
    expect(updateAvailability(true, "0.0.3", "v0.0.2", "ready")).toEqual({
      checked: true,
      state: "up-to-date",
      available: false,
    });
    // A stable release is newer than a pre-release of the same core version.
    expect(updateAvailability(true, "1.0.0-rc.1", "v1.0.0", "ready")).toEqual({
      checked: true,
      state: "available",
      available: true,
      latest: "v1.0.0",
    });
  });

  it("reports the latest tag when semver-newer than the running version", () => {
    expect(updateAvailability(true, "0.0.1", "v0.0.2", "ready")).toEqual({
      checked: true,
      state: "available",
      available: true,
      latest: "v0.0.2",
    });
  });
});
