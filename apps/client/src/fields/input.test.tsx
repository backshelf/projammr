import { fieldKind } from "@/fields";
import type { FieldConfig, FieldValue } from "@/fields/types";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

afterEach(cleanup);

const renderEditor = (
  name: "text" | "number",
  value: FieldValue,
  { seed, config = {} }: { seed?: string; config?: FieldConfig } = {}
) => {
  const Editor = fieldKind(name).Editor!;
  const onCommit = mock();
  const onCancel = mock();
  render(
    <Editor
      value={value}
      config={config}
      seed={seed}
      onCommit={onCommit}
      onCancel={onCancel}
    />
  );
  return {
    input: screen.getByRole("textbox") as HTMLInputElement,
    onCommit,
    onCancel,
  };
};

describe("inline input editors", () => {
  it("focuses on mount, respects seed, commits parsed text on Enter, and cancels on Escape or blur", () => {
    const { input, onCommit, onCancel } = renderEditor("text", "Kick", {
      seed: "s",
    });
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("s");

    fireEvent.change(input, { target: { value: "  Snare " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledWith("Snare");
    expect(onCancel).not.toHaveBeenCalled();

    cleanup();
    const esc = renderEditor("text", "Kick");
    fireEvent.keyDown(esc.input, { key: "Escape" });
    expect(esc.onCancel).toHaveBeenCalledTimes(1);
    expect(esc.onCommit).not.toHaveBeenCalled();

    cleanup();
    const blurred = renderEditor("text", "Kick");
    fireEvent.blur(blurred.input);
    expect(blurred.onCancel).toHaveBeenCalledTimes(1);
  });

  it("blocks invalid or blank required drafts inline, marks aria-invalid, and clears the error on next edit", () => {
    const { input, onCommit, onCancel } = renderEditor("number", 3);
    fireEvent.change(input, { target: { value: "12abc" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(screen.getByRole("alert").textContent).toBe("Must be a number");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "12" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledWith(12);
  });

  it("stops navigation keys from bubbling out to the grid", () => {
    const { input } = renderEditor("text", "Kick");
    const reached = mock();
    document.body.addEventListener("keydown", reached);
    fireEvent.keyDown(input, { key: "ArrowLeft" });
    document.body.removeEventListener("keydown", reached);
    expect(reached).not.toHaveBeenCalled();
  });

  it("suggest editor wires datalist suggestions while still committing free text", () => {
    const Editor = fieldKind("suggest").Editor!;
    const onCommit = mock();
    const { container } = render(
      <Editor
        value="Logic"
        config={{ suggestions: ["Ableton Live", "Logic"] }}
        onCommit={onCommit}
        onCancel={mock()}
      />
    );
    const input = screen.getByRole("combobox");
    expect(input.getAttribute("list")).toBe(
      container.querySelector("datalist")!.id
    );

    fireEvent.change(input, { target: { value: " Reaper " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledWith("Reaper");
  });

  it("list editor formats entries joined and commits them parsed as an array", () => {
    const Editor = fieldKind("list").Editor!;
    const onCommit = mock();
    render(
      <Editor
        value={["Ada", "Bea"]}
        config={{}}
        onCommit={onCommit}
        onCancel={mock()}
      />
    );
    const input = screen.getByRole("textbox") as HTMLInputElement;
    expect(input.value).toBe("Ada, Bea");
    fireEvent.change(input, { target: { value: "Ada, Bea,, Cy" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledWith(["Ada", "Bea", "Cy"]);
  });
});
