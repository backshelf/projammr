import { describe, expect, it } from "bun:test";
import { mentionedIn } from "./mentions.js";

const olive = { name: "Olive" };
const owner = { name: "Olive Owner" };
const zoe = { name: "Zoë" };
const people = [olive, owner, zoe];

describe("mentionedIn", () => {
  it("names people whole, longest first and in any case", () => {
    expect(mentionedIn("@olive owner, too loud", people)).toEqual([owner]);
    expect(mentionedIn("@Olive: too loud", people)).toEqual([olive]);
    expect(mentionedIn("ask @Zoë", people)).toEqual([zoe]);
  });

  it("names nobody from an address, part of a name, or a bare @", () => {
    expect(mentionedIn("me@olive.example", people)).toEqual([]);
    expect(mentionedIn("@Olives are nice", people)).toEqual([]);
    expect(mentionedIn("meet @ 5", people)).toEqual([]);
  });

  it("names everyone who shares the name", () => {
    const other = { name: "olive" };
    expect(mentionedIn("@Olive", [olive, other])).toEqual([olive, other]);
  });
});
