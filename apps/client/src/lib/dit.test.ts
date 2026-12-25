import { describe, expect, it } from "bun:test";
import { ditPlatformOf } from "./dit";

const on = (userAgent: string, maxTouchPoints = 0) =>
  ditPlatformOf({ userAgent, maxTouchPoints });

describe("ditPlatformOf", () => {
  it("names the installer for each desktop dit ships on", () => {
    expect(
      on("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0.0.0", 10)
    ).toBe("windows");
    expect(
      on("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15")
    ).toBe("macos");
    expect(on("Mozilla/5.0 (X11; Linux x86_64) Firefox/146.0")).toBe("linux");
  });

  it("names none where dit has no installer", () => {
    expect(on("Mozilla/5.0 (Linux; Android 15; Pixel 9)", 5)).toBeNull();
    expect(
      on("Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)", 5)
    ).toBeNull();
    // An iPad asking for desktop sites.
    expect(
      on("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15", 5)
    ).toBeNull();
    expect(on("Mozilla/5.0 (X11; CrOS x86_64 15917.71.0)")).toBeNull();
  });
});
