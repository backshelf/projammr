import { fieldKind } from "@/fields";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

afterEach(cleanup);

describe("date and checkbox field controls", () => {
  it("date editor focuses on mount, commits dates or null on Enter, and cancels on Escape", () => {
    const Editor = fieldKind("date").Editor!;
    const onCommit = mock();
    const onCancel = mock();
    const { container } = render(
      <Editor
        value="2026-03-04"
        config={{}}
        onCommit={onCommit}
        onCancel={onCancel}
      />
    );
    const input = container.querySelector("input") as HTMLInputElement;
    expect(input.type).toBe("date");
    expect(document.activeElement).toBe(input);

    fireEvent.change(input, { target: { value: "2026-05-06" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledWith("2026-05-06");

    fireEvent.change(input, { target: { value: "" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledWith(null);

    fireEvent.keyDown(input, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("checkbox draft input toggles raw string state and display checkbox is non-tabbable", () => {
    const Draft = fieldKind("checkbox").DraftInput;
    const onChange = mock();
    render(
      <Draft
        raw="false"
        config={{}}
        onChange={onChange}
        invalid={false}
        id="x"
      />
    );
    const box = screen.getByRole("checkbox") as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    expect(onChange).toHaveBeenCalledWith("true");

    cleanup();
    const Display = fieldKind("checkbox").Display!;
    render(<Display value config={{}} />);
    const displayBox = screen.getByRole("checkbox") as HTMLInputElement;
    expect(displayBox.checked).toBe(true);
    expect(displayBox.tabIndex).toBe(-1);
  });
});
