import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { INK, INK_DARK, PAPER_DARK, PAPER_LIGHT } from "./brand-colours";

/**
 * Converts an achromatic OKLCH colour `oklch(L 0 0)` to its 6-digit `#rrggbb`
 * hex equivalent: with chroma 0, linear sRGB is `L^3`, then standard sRGB
 * transfer curve and 8-bit rounding.
 */
function achromaticOklchToHex(lightness: number): string {
  const linear = lightness ** 3;
  const srgb =
    linear <= 0.0031308
      ? 12.92 * linear
      : 1.055 * linear ** (1 / 2.4) - 0.055;
  const channel = Math.min(255, Math.max(0, Math.round(srgb * 255)))
    .toString(16)
    .padStart(2, "0");
  return `#${channel}${channel}${channel}`;
}

function readTokenLightness(css: string, selector: string, token: string): number {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const blockMatch = new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`).exec(css);
  if (!blockMatch) {
    throw new Error(`Missing CSS block for selector ${selector}`);
  }
  const tokenMatch = new RegExp(
    `${token}:\\s*oklch\\(([0-9.]+)\\s+0\\s+0\\);`
  ).exec(blockMatch[1]!);
  if (!tokenMatch) {
    throw new Error(`Missing achromatic token ${token} in ${selector}`);
  }
  return Number(tokenMatch[1]);
}

describe("brand-colours parity with foundation.css", () => {
  it("matches :root and .dark --paper and --ink tokens exactly", () => {
    const css = readFileSync(
      path.resolve(import.meta.dirname, "../styles/foundation.css"),
      "utf8"
    );

    expect(PAPER_LIGHT).toBe(
      achromaticOklchToHex(readTokenLightness(css, ":root", "--paper"))
    );
    expect(INK).toBe(
      achromaticOklchToHex(readTokenLightness(css, ":root", "--ink"))
    );
    expect(PAPER_DARK).toBe(
      achromaticOklchToHex(readTokenLightness(css, ".dark", "--paper"))
    );
    expect(INK_DARK).toBe(
      achromaticOklchToHex(readTokenLightness(css, ".dark", "--ink"))
    );
  });
});
