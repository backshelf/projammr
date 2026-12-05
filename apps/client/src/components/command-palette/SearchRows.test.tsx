import { searchKindLabel } from "@/components/command-palette/SearchRows";
import { entityModule } from "@/entities";
import type { SearchResultType } from "@workspace/api/api";
import { describe, expect, it } from "bun:test";

describe("searchKindLabel", () => {
  it("derives entity result labels from entityModule nouns", () => {
    for (const type of ["collection", "track", "session"] as const) {
      const singular = entityModule(type).nouns.singular;
      const expected = singular[0]!.toUpperCase() + singular.slice(1);
      expect(searchKindLabel({ type })).toBe(expected);
    }
  });

  it("returns labels for non-entity search result types", () => {
    const expected: Record<
      Exclude<SearchResultType, "collection" | "track" | "session">,
      string
    > = {
      repo: "Repo",
      commit: "Commit",
      plugin: "Plugin",
      sample: "Sample",
      comment: "Comment",
      asset: "Asset",
    };

    for (const [type, label] of Object.entries(expected)) {
      expect(searchKindLabel({ type: type as SearchResultType })).toBe(label);
    }
  });
});
