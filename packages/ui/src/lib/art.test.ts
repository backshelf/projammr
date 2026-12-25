import { describe, expect, it } from "bun:test";

import { artVarsFromAccent } from "./art";

describe("artVarsFromAccent", () => {
  it("emits theme-specific OKLCH accent tokens with chroma capping and cover image URL", () => {
    const vars = artVarsFromAccent(220.7, 0.108, "/covers/a.jpg");
    expect(vars["--art-light"]).toBe("oklch(0.44 0.140 220.7)");
    expect(vars["--art-glow-light"]).toBe("oklch(0.72 0.108 220.7)");
    expect(vars["--art-dark"]).toBe("oklch(0.78 0.135 220.7)");
    expect(vars["--art-glow-dark"]).toBe("oklch(0.45 0.108 220.7)");
    expect(vars["--art-image"]).toBe('url("/covers/a.jpg")');

    const capped = artVarsFromAccent(10, 0.4);
    expect(capped["--art-light"]).toBe("oklch(0.44 0.190 10.0)");
    expect(capped["--art-dark"]).toBe("oklch(0.78 0.170 10.0)");
    expect(capped["--art-glow-light"]).toBe("oklch(0.72 0.140 10.0)");
    expect(capped["--art-image"]).toBe("none");

    expect(artVarsFromAccent(40, null)["--art-light"]).toBe(
      "oklch(0.44 0.000 40.0)"
    );
  });

  it("falls back to --art-fallback tokens with grayscale defaults when hue is null", () => {
    const vars = artVarsFromAccent(null, 0.1);
    expect(vars["--art-light"]).toBe(
      "var(--art-fallback-light, oklch(0.45 0 0))"
    );
    expect(vars["--art-glow-light"]).toBe(
      "var(--art-fallback-glow-light, oklch(0.65 0 0))"
    );
    expect(vars["--art-dark"]).toBe("var(--art-fallback-dark, oklch(0.8 0 0))");
    expect(vars["--art-glow-dark"]).toBe(
      "var(--art-fallback-glow-dark, oklch(0.38 0 0))"
    );
  });
});
