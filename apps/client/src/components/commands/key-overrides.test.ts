import { describe, expect, it } from "bun:test";
import { clientKeyOverrides } from "@/components/commands/key-overrides";

describe("clientKeyOverrides", () => {
  it("prevents unbinding reserved commands while allowing rebinding them and unbinding others", () => {
    expect(clientKeyOverrides({ "keyboard-shortcuts": [] })).toEqual({});
    expect(clientKeyOverrides({ "command-palette": [] })).toEqual({});
    expect(clientKeyOverrides({ "command-palette": ["mod+j"] })).toEqual({
      "command-palette": ["mod+j"],
    });
    expect(clientKeyOverrides({ "toggle-sidebar": [] })).toEqual({
      "toggle-sidebar": [],
    });
  });

  it("links close-keyboard-shortcuts to keyboard-shortcuts and ignores its own stored entry", () => {
    expect(clientKeyOverrides({ "keyboard-shortcuts": ["f1"] })).toEqual({
      "keyboard-shortcuts": ["f1"],
      "close-keyboard-shortcuts": ["f1"],
    });
    expect(clientKeyOverrides({ "close-keyboard-shortcuts": ["x"] })).toEqual(
      {}
    );
    expect(
      clientKeyOverrides({
        "keyboard-shortcuts": ["f1"],
        "close-keyboard-shortcuts": ["x"],
      })
    ).toEqual({
      "keyboard-shortcuts": ["f1"],
      "close-keyboard-shortcuts": ["f1"],
    });
    expect(
      clientKeyOverrides({
        "keyboard-shortcuts": [],
        "close-keyboard-shortcuts": ["x"],
      })
    ).toEqual({});
  });

  it("passes unknown ids through untouched", () => {
    expect(clientKeyOverrides({ nonsense: ["q"] })).toEqual({
      nonsense: ["q"],
    });
  });
});
