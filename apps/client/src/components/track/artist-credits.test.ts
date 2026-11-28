import { describe, expect, it } from "bun:test";
import { artistOptions, creditArtist, keyedCredits } from "./artist-credits";

const vocabulary = ["Ada Vale", "Juno Park", "Marlow Reed"];

describe("artist-credits", () => {
  it("keys repeated artist credits by occurrence to avoid duplicate React keys", () => {
    expect(
      keyedCredits(["Ada Vale", "Juno Park", "Ada Vale"]).map((c) => c.key)
    ).toEqual(["Ada Vale", "Juno Park", "Ada Vale#2"]);
  });

  it("filters uncredited artists case-insensitively and offers create only for new names", () => {
    expect(artistOptions(vocabulary, ["Juno Park"], "  ")).toEqual({
      matches: ["Ada Vale", "Marlow Reed"],
      create: null,
    });
    expect(artistOptions(vocabulary, [], "re").matches).toEqual([
      "Marlow Reed",
    ]);
    expect(artistOptions(vocabulary, [], " Iris Hale ").create).toBe(
      "Iris Hale"
    );
    expect(artistOptions(vocabulary, [], "ada vale").create).toBeNull();
    expect(artistOptions([], ["Iris Hale"], "iris hale").create).toBeNull();
  });

  it("uses the project's spelling on case mismatch, trims new names, and ignores blank or duplicate credits", () => {
    expect(creditArtist(vocabulary, ["Juno Park"], "ada VALE")).toEqual([
      "Juno Park",
      "Ada Vale",
    ]);
    expect(creditArtist(vocabulary, [], "  Iris Hale ")).toEqual(["Iris Hale"]);

    const credited = ["Ada Vale"];
    expect(creditArtist(vocabulary, credited, " ")).toBe(credited);
    expect(creditArtist(vocabulary, credited, "ADA VALE")).toBe(credited);
  });
});
