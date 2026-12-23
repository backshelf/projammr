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
    expect(blurred.onCommit).not.toHaveBeenCalled();
  });

  it("commits changed valid drafts on blur, cancels invalid drafts on blur, and guards against duplicate settles", () => {
    const changed = renderEditor("text", "Kick");
    fireEvent.change(changed.input, { target: { value: "  Hat " } });
    fireEvent.blur(changed.input);
    expect(changed.onCommit).toHaveBeenCalledTimes(1);
    expect(changed.onCommit).toHaveBeenCalledWith("Hat");
    expect(changed.onCancel).not.toHaveBeenCalled();

    cleanup();
    const seeded = renderEditor("text", "Kick", { seed: "H" });
    fireEvent.blur(seeded.input);
    expect(seeded.onCommit).toHaveBeenCalledTimes(1);
    expect(seeded.onCommit).toHaveBeenCalledWith("H");

    cleanup();
    const invalid = renderEditor("number", 3);
    fireEvent.change(invalid.input, { target: { value: "not-a-number" } });
    fireEvent.blur(invalid.input);
    expect(invalid.onCommit).not.toHaveBeenCalled();
    expect(invalid.onCancel).toHaveBeenCalledTimes(1);

    cleanup();
    const afterEnter = renderEditor("text", "Kick");
    fireEvent.change(afterEnter.input, { target: { value: "Clap" } });
    fireEvent.keyDown(afterEnter.input, { key: "Enter" });
    fireEvent.blur(afterEnter.input);
    expect(afterEnter.onCommit).toHaveBeenCalledTimes(1);
    expect(afterEnter.onCancel).not.toHaveBeenCalled();

    cleanup();
    const afterEscape = renderEditor("text", "Kick");
    fireEvent.change(afterEscape.input, { target: { value: "Clap" } });
    fireEvent.keyDown(afterEscape.input, { key: "Escape" });
    fireEvent.blur(afterEscape.input);
    expect(afterEscape.onCancel).toHaveBeenCalledTimes(1);
    expect(afterEscape.onCommit).not.toHaveBeenCalled();
  });

  it("commits and advances on Tab / Shift+Tab, blocks invalid drafts on Tab, and skips redundant commits when unchanged", () => {
    const next = renderEditor("text", "Kick");
    fireEvent.change(next.input, { target: { value: "  Rim " } });
    const tabNotPrevented = fireEvent.keyDown(next.input, { key: "Tab" });
    expect(tabNotPrevented).toBe(false);
    expect(next.onCommit).toHaveBeenCalledTimes(1);
    expect(next.onCommit).toHaveBeenCalledWith("Rim", "next");
    fireEvent.blur(next.input);
    expect(next.onCommit).toHaveBeenCalledTimes(1);
    expect(next.onCancel).not.toHaveBeenCalled();

    cleanup();
    const prev = renderEditor("text", "Kick");
    fireEvent.change(prev.input, { target: { value: "Tom" } });
    const shiftTabNotPrevented = fireEvent.keyDown(prev.input, {
      key: "Tab",
      shiftKey: true,
    });
    expect(shiftTabNotPrevented).toBe(false);
    expect(prev.onCommit).toHaveBeenCalledTimes(1);
    expect(prev.onCommit).toHaveBeenCalledWith("Tom", "previous");

    cleanup();
    const unchanged = renderEditor("text", "Kick");
    fireEvent.keyDown(unchanged.input, { key: "Tab" });
    expect(unchanged.onCommit).not.toHaveBeenCalled();
    expect(unchanged.onCancel).toHaveBeenCalledTimes(1);
    expect(unchanged.onCancel).toHaveBeenCalledWith("next");

    cleanup();
    const invalid = renderEditor("number", 3);
    fireEvent.change(invalid.input, { target: { value: "12abc" } });
    const invalidNotPrevented = fireEvent.keyDown(invalid.input, {
      key: "Tab",
    });
    expect(invalidNotPrevented).toBe(false);
    expect(screen.getByRole("alert").textContent).toBe("Must be a number");
    expect(invalid.onCommit).not.toHaveBeenCalled();
    expect(invalid.onCancel).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(invalid.input);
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
