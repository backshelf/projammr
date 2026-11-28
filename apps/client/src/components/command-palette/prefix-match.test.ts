import { describe, expect, it } from "bun:test";
import { matchPrefixCommand } from "./prefix-match";

const COMMANDS = [
  { id: "play", prefix: "play " },
  { id: "go", prefix: "go " },
];

describe("matchPrefixCommand", () => {
  it("matches a completed prefix case-insensitively while preserving and trimming the remainder", () => {
    expect(matchPrefixCommand(COMMANDS, "play low tide")).toMatchObject({
      command: { id: "play" },
      remainder: "low tide",
    });
    expect(matchPrefixCommand(COMMANDS, "PLAY   Low Tide  ")?.remainder).toBe(
      "Low Tide"
    );
    expect(matchPrefixCommand(COMMANDS, "play ")).toMatchObject({
      command: { id: "play" },
      remainder: "",
    });
  });

  it("rejects partial, mid-query, and unmatched prefixes, and prefers the first overlapping command", () => {
    expect(matchPrefixCommand(COMMANDS, "pla")).toBeNull();
    expect(matchPrefixCommand(COMMANDS, "play")).toBeNull();
    expect(matchPrefixCommand(COMMANDS, "songs to play now")).toBeNull();
    expect(matchPrefixCommand(COMMANDS, "low tide")).toBeNull();
    expect(matchPrefixCommand(COMMANDS, "")).toBeNull();

    const overlapping = [
      { id: "p", prefix: "p " },
      { id: "play", prefix: "play " },
    ];
    expect(matchPrefixCommand(overlapping, "p low")?.command.id).toBe("p");
  });

  it("matches complete aliases and ignores partial, unknown, or blank ones", () => {
    expect(
      matchPrefixCommand(COMMANDS, "P low tide", { p: "play" })
    ).toMatchObject({
      command: { id: "play" },
      remainder: "low tide",
    });
    expect(matchPrefixCommand(COMMANDS, "pl", { pl: "play" })).toBeNull();
    expect(matchPrefixCommand(COMMANDS, "plx low", { pl: "play" })).toBeNull();
    expect(matchPrefixCommand(COMMANDS, "x low", { x: "gone" })).toBeNull();
    expect(matchPrefixCommand(COMMANDS, " low", { " ": "play" })).toBeNull();
  });

  it("keeps a command's own prefix ahead of an alias pointing to another command", () => {
    expect(
      matchPrefixCommand(COMMANDS, "go home", { go: "play" })?.command.id
    ).toBe("go");
  });
});
