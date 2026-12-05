import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { PromptLine, type CommandBarSuggestion } from "./prompt";

afterEach(cleanup);

describe("PromptLine", () => {
  it("clamps active index on empty or shrinking suggestions and selects via pointerDown", () => {
    const runFirst = mock(() => {});
    const runSecond = mock(() => {});
    const onClose = mock(() => {});
    const suggestions: CommandBarSuggestion[] = [
      { id: "a", label: "First", run: runFirst },
      { id: "b", label: "Second", run: runSecond },
    ];

    const { rerender } = render(
      <PromptLine
        position="bottom"
        prompt={{
          open: true,
          value: "",
          onChange: () => {},
          onClose,
          suggestions: [],
          placeholder: "Command",
        }}
      />
    );

    const input = screen.getByRole("combobox", { name: "Command" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBeNull();

    // Select second suggestion, then shrink list to 1 item -> active clamps to 0.
    rerender(
      <PromptLine
        position="bottom"
        prompt={{
          open: true,
          value: "",
          onChange: () => {},
          onClose,
          suggestions,
          placeholder: "Command",
        }}
      />
    );
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(
      screen
        .getByRole("option", { name: "Second" })
        .getAttribute("aria-selected")
    ).toBe("true");

    rerender(
      <PromptLine
        position="bottom"
        prompt={{
          open: true,
          value: "f",
          onChange: () => {},
          onClose,
          suggestions: [suggestions[0]!],
          placeholder: "Command",
        }}
      />
    );
    expect(
      screen
        .getByRole("option", { name: "First" })
        .getAttribute("aria-selected")
    ).toBe("true");

    fireEvent.pointerDown(screen.getByRole("option", { name: "First" }));
    expect(runFirst).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
