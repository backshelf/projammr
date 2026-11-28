import { describe, expect, it } from "bun:test";
import { COMMANDS } from "@/components/commands/index";
import { LINKED_CLIENT_COMMANDS } from "@workspace/settings/groups/keybindings";
import { CLIENT_KEY_COMMANDS, withKeys } from "./keybinding-commands";
import { conflicts } from "./keybinding-rules";

const client = (id: string) => {
  const command = CLIENT_KEY_COMMANDS.find((each) => each.id === id);
  if (!command) throw new Error(`No client command ${id}`);
  return command;
};

describe("CLIENT_KEY_COMMANDS", () => {
  it("lists every command except linked ones, keyless ones included", () => {
    const linked = Object.keys(LINKED_CLIENT_COMMANDS);

    expect(CLIENT_KEY_COMMANDS).toHaveLength(COMMANDS.length - linked.length);
    for (const id of linked) {
      expect(CLIENT_KEY_COMMANDS.some((each) => each.id === id)).toBe(false);
    }
    expect(client("open-lab").defaults).toEqual([]);
  });

  it("starts with no clash among the shipped defaults", () => {
    expect(conflicts(CLIENT_KEY_COMMANDS, {})).toEqual([]);
  });
});

describe("withKeys", () => {
  const lab = client("toggle-lab");

  it("writes an override without mutating input, and drops it when matching defaults", () => {
    const overrides = { other: ["F1"] };
    expect(withKeys(overrides, lab, ["F9"])).toEqual({
      other: ["F1"],
      "toggle-lab": ["F9"],
    });
    expect(overrides).toEqual({ other: ["F1"] });
    expect(withKeys({ "toggle-lab": ["F9"] }, lab, ["l"])).toEqual({});
  });

  it("keeps an empty list for a command with defaults, and drops it for a keyless command", () => {
    expect(withKeys({}, lab, [])).toEqual({ "toggle-lab": [] });
    expect(withKeys({ "open-lab": ["F9"] }, client("open-lab"), [])).toEqual(
      {}
    );
  });
});
