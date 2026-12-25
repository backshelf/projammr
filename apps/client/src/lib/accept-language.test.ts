import { describe, expect, it } from "bun:test";
import { FALLBACK_LOCALE, preferredLocale } from "./accept-language";

describe("preferredLocale", () => {
  it("takes the tag with the highest weight, the first of two alike", () => {
    expect(preferredLocale("en-US,en;q=0.9,de;q=0.8")).toBe("en-US");
    expect(preferredLocale("de;q=0.5, fr-CA;q=0.9, it;q=0.9")).toBe("fr-CA");
    expect(preferredLocale("de-de")).toBe("de-DE");
  });

  it("falls back when the header names no locale it can use", () => {
    for (const header of [null, "", "*", "not a tag", "de;q=0"]) {
      expect(preferredLocale(header)).toBe(FALLBACK_LOCALE);
    }
  });
});
