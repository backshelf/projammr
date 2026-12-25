import { describe, expect, it } from "bun:test";

import { resolveViewportTier } from "./viewport";

describe("resolveViewportTier", () => {
  it("prefers Sec-CH-UA-Mobile over User-Agent when present", () => {
    expect(
      resolveViewportTier(
        new Headers({
          "sec-ch-ua-mobile": "?1",
          "user-agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
        })
      )
    ).toBe("mobile");

    expect(
      resolveViewportTier(
        new Headers({
          "sec-ch-ua-mobile": "?0",
          "user-agent":
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
        })
      )
    ).toBe("desktop");
  });

  it("falls back to User-Agent for phone browsers without client hints", () => {
    expect(
      resolveViewportTier(
        new Headers({
          "user-agent":
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
        })
      )
    ).toBe("mobile");

    expect(
      resolveViewportTier(
        new Headers({
          "user-agent":
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
        })
      )
    ).toBe("mobile");
  });

  it("resolves tablets, desktops, and missing headers to desktop", () => {
    expect(
      resolveViewportTier(
        new Headers({
          "user-agent":
            "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
        })
      )
    ).toBe("desktop");

    expect(
      resolveViewportTier(
        new Headers({
          "user-agent":
            "Mozilla/5.0 (Linux; Android 14; Pixel Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        })
      )
    ).toBe("desktop");

    expect(
      resolveViewportTier(
        new Headers({
          "user-agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        })
      )
    ).toBe("desktop");

    expect(resolveViewportTier(new Headers())).toBe("desktop");
  });
});
