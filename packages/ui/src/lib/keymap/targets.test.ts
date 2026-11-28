import { describe, expect, it } from "bun:test";
import { isActivationTarget, isTypingTarget } from "./targets";

type FakeTarget = {
  tagName: string;
  isContentEditable?: boolean;
  role?: string;
};

function elementFrom(target: FakeTarget) {
  return {
    tagName: target.tagName,
    isContentEditable: target.isContentEditable ?? false,
    getAttribute: (name: string) =>
      name === "role" ? (target.role ?? null) : null,
  } as unknown as HTMLElement;
}

describe("keymap targets", () => {
  it("isTypingTarget matches inputs, textareas, selects, and contenteditable, and ignores ordinary/null targets", () => {
    expect(isTypingTarget(elementFrom({ tagName: "INPUT" }))).toBe(true);
    expect(isTypingTarget(elementFrom({ tagName: "TEXTAREA" }))).toBe(true);
    expect(isTypingTarget(elementFrom({ tagName: "SELECT" }))).toBe(true);
    expect(
      isTypingTarget(elementFrom({ tagName: "DIV", isContentEditable: true }))
    ).toBe(true);
    expect(isTypingTarget(elementFrom({ tagName: "DIV" }))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });

  it("isActivationTarget matches controls and roles while letting Enter pass through grid cells", () => {
    expect(isActivationTarget(elementFrom({ tagName: "BUTTON" }))).toBe(true);
    expect(isActivationTarget(elementFrom({ tagName: "A" }))).toBe(true);
    expect(
      isActivationTarget(elementFrom({ tagName: "DIV", role: "slider" }))
    ).toBe(true);

    const cell = elementFrom({ tagName: "TD", role: "gridcell" });
    expect(isActivationTarget(cell, "Enter")).toBe(false);
    expect(isActivationTarget(cell, "space")).toBe(true);
    expect(isActivationTarget(cell)).toBe(true);

    expect(isActivationTarget(elementFrom({ tagName: "DIV" }))).toBe(false);
    expect(isActivationTarget(null)).toBe(false);
  });
});
