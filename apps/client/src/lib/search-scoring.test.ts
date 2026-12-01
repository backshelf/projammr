import {
  scoreMultiField,
  scoreTextField,
  tokenizeSearch,
} from "@/lib/search-scoring";
import { describe, expect, it } from "bun:test";

describe("search-scoring", () => {
  it("ranks exact > prefix > word-start > substring > initials", () => {
    const score = (text: string, q: string) =>
      scoreTextField(text, q.toLowerCase(), tokenizeSearch(q));

    const exact = score("Low Tide", "low tide");
    const prefix = score("Low Tide (Demo)", "low tide");
    const wordStart = score("Midnight Low Tide", "low tide");
    const substring = score("Slowly Rising Tide", "low");
    const initials = score("Low Tide", "lt");

    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(wordStart);
    expect(wordStart).toBeGreaterThan(substring);
    expect(substring).toBeGreaterThan(initials);
    expect(initials).toBeGreaterThan(0);
  });

  it("limits 1-char queries to word prefixes to avoid single-letter noise", () => {
    const score = (text: string, q: string) =>
      scoreTextField(text, q.toLowerCase(), tokenizeSearch(q));

    expect(score("Canopy", "c")).toBeGreaterThan(0);
    expect(score("Night Canopy", "c")).toBeGreaterThan(0);
    expect(score("Echo", "c")).toBe(0);
  });

  it("supports cross-field multi-word queries and blocks short mid-word hits on prose descriptions", () => {
    const cross = scoreMultiField(
      [
        { text: "Velvet Horizon", weight: 1.0, strong: true },
        { text: "Klara Moon", weight: 0.85, strong: true },
      ],
      "klara horizon"
    );
    expect(cross.score).toBeGreaterThan(0);
    expect(cross.strong).toBe(true);

    const proseShortMidWord = scoreMultiField(
      [
        { text: "Sidebar width", weight: 1.0, strong: true },
        {
          text: "Controls how wide the navigation column is.",
          weight: 0.35,
          strong: false,
          options: { wordPrefixForShort: true },
        },
      ],
      "tro"
    );
    expect(proseShortMidWord.score).toBe(0);
  });
});
