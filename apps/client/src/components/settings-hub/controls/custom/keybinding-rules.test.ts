import { describe, expect, it } from "bun:test";
import { GLOBAL_SCOPE } from "@workspace/ui/lib/keymap";
import {
  checkBinding,
  conflicts,
  refusalText,
  type BindableCommand,
} from "./keybinding-rules";

const command = (
  id: string,
  defaults: string[],
  extra: Partial<BindableCommand> = {}
): BindableCommand => ({
  id,
  label: `Label ${id}`,
  scope: GLOBAL_SCOPE,
  defaults,
  ...extra,
});

const commands: BindableCommand[] = [
  command("a", ["x"]),
  command("b", ["y"]),
  command("go-project", ["g p"]),
  command("tab", ["j"], { scope: "table" }),
  command("seek", ["1"], { digits: true }),
  command("help", ["?"], { reserved: true }),
  command("tenth", ["0"], { fixed: true, digits: true }),
];

describe("checkBinding", () => {
  it("allows free keys, the command's own current key, and combos used in a different scope", () => {
    expect(checkBinding(commands, {}, "a", ["z"])).toBeNull();
    expect(checkBinding(commands, {}, "a", ["x"])).toBeNull();
    expect(checkBinding(commands, {}, "a", ["j"])).toBeNull();
    expect(checkBinding(commands, {}, "tab", ["x"])).toBeNull();
  });

  it("refuses a combo taken in the same scope, comparing against effective overrides", () => {
    expect(checkBinding(commands, {}, "a", ["y"])).toEqual({
      kind: "taken",
      combo: "y",
      other: { id: "b", label: "Label b" },
    });
    expect(checkBinding(commands, {}, "b", ["x"])?.kind).toBe("taken");
    expect(checkBinding(commands, { a: ["z"] }, "b", ["x"])).toBeNull();
    expect(checkBinding(commands, { a: ["z"] }, "b", ["z"])?.kind).toBe(
      "taken"
    );
  });

  it("refuses prefix clashes between single keys and chords, while allowing shared chord openers", () => {
    expect(checkBinding(commands, {}, "a", ["g"])).toEqual({
      kind: "opens-chord",
      combo: "g",
      other: { id: "go-project", label: "Label go-project" },
      chord: "g p",
    });
    expect(checkBinding(commands, {}, "go-project", ["x q"])).toEqual({
      kind: "behind-single",
      combo: "x q",
      other: { id: "a", label: "Label a" },
    });
    expect(checkBinding(commands, {}, "a", ["g c"])).toBeNull();
    expect(checkBinding(commands, {}, "go-project", ["g c"])).toBeNull();
  });

  it("refuses a bare digit unless the command takes digits", () => {
    expect(checkBinding(commands, {}, "a", ["5"])).toEqual({
      kind: "digit",
      combo: "5",
    });
    expect(checkBinding(commands, {}, "seek", ["5"])).toBeNull();
    expect(checkBinding(commands, {}, "a", ["mod+5"])).toBeNull();
  });

  it("refuses a key that types for a command that runs while typing", () => {
    const typing = [
      command("send", ["mod+Enter"], { scope: "compose", typing: true }),
    ];
    for (const combo of ["y", "shift+y", "space", "g t", "?"]) {
      expect(checkBinding(typing, {}, "send", [combo])).toEqual({
        kind: "types",
        combo,
      });
    }
    for (const combo of ["Enter", "mod+y", "alt+y", "mod+shift+y"]) {
      expect(checkBinding(typing, {}, "send", [combo])).toBeNull();
    }
  });

  it("enforces reserved (must keep a key) and fixed (unchangeable) commands", () => {
    expect(checkBinding(commands, {}, "help", [])).toEqual({
      kind: "must-keep-key",
    });
    expect(checkBinding(commands, {}, "a", [])).toBeNull();

    expect(checkBinding(commands, {}, "tenth", ["z"])).toEqual({
      kind: "fixed",
    });
    expect(checkBinding(commands, {}, "tenth", [])).toEqual({ kind: "fixed" });
    expect(checkBinding(commands, {}, "tenth", ["0"])).toBeNull();
  });

  it("refuses non-canonical combos", () => {
    expect(checkBinding(commands, {}, "a", ["shift+mod+z"])).toEqual({
      kind: "invalid",
      combo: "shift+mod+z",
    });
    expect(checkBinding(commands, {}, "a", ["nonsense key"])?.kind).toBe(
      "invalid"
    );
  });
});

describe("conflicts", () => {
  it("is empty for a clean map and reports clashes on both commands plus invalid stored rules", () => {
    expect(conflicts(commands, {})).toEqual([]);
    expect(conflicts(commands, { a: ["y"] })).toEqual([
      {
        id: "a",
        refusal: {
          kind: "taken",
          combo: "y",
          other: { id: "b", label: "Label b" },
        },
      },
      {
        id: "b",
        refusal: {
          kind: "taken",
          combo: "y",
          other: { id: "a", label: "Label a" },
        },
      },
    ]);
    expect(conflicts(commands, { help: [], a: ["7"] })).toEqual([
      { id: "a", refusal: { kind: "digit", combo: "7" } },
      { id: "help", refusal: { kind: "must-keep-key" } },
    ]);
  });
});

describe("refusalText", () => {
  it("renders modifiers for the platform", () => {
    const taken = {
      kind: "taken",
      combo: "mod+k",
      other: { id: "b", label: "Go to project" },
    } as const;
    expect(refusalText(taken, true)).toBe("⌘+K already runs Go to project.");
    expect(refusalText(taken, false)).toBe(
      "Ctrl+K already runs Go to project."
    );
  });
});
