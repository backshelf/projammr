import { describe, expect, it } from "bun:test";

import { installPlatformOf } from "./install";

describe("installPlatformOf", () => {
  it.each([
    [
      "an iPhone",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)",
      5,
      "apple",
    ],
    [
      "an iPad calling itself a Mac",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
      5,
      "apple",
    ],
    [
      "an Android phone",
      "Mozilla/5.0 (Linux; Android 16; Pixel 10)",
      5,
      "android",
    ],
  ] as const)(
    "gives %s its own steps",
    (_, userAgent, maxTouchPoints, platform) => {
      expect(installPlatformOf({ userAgent, maxTouchPoints })).toBe(platform);
    }
  );
});
