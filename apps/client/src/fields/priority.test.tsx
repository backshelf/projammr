import { FIELD_KINDS } from "@/fields";
import {
  HIGH as high,
  NONE as none,
  scaleLevel as level,
  SEEDED_SCALE,
} from "@/fields/priority-fixture";
import type { FieldConfig, FieldValue } from "@/fields/types";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { afterEach, describe, expect, it, mock } from "bun:test";

afterEach(cleanup);

const { parse, format, Editor, DraftInput, Display, optimisticPatch } =
  FIELD_KINDS.priority;

const scale: FieldConfig = { priorityLevels: SEEDED_SCALE };

const renderEditor = (value: FieldValue, seed?: string) => {
  const onCommit = mock();
  const onCancel = mock();
  render(
    <Editor
      value={value}
      config={scale}
      seed={seed}
      onCommit={onCommit}
      onCancel={onCancel}
    />,
    { wrapper: MotionProvider }
  );
  return { onCommit, onCancel };
};

const pick = (name: string) => {
  const option = screen.getByRole("option", { name });
  fireEvent.pointerDown(option);
  fireEvent.click(option);
};

describe("priority parsing and optimistic patch", () => {
  it("prefers exact case and numeric level names over raw level ids, and handles missing scales", () => {
    const shouty = level(16, "HIGH", 5);
    expect(parse("HIGH", { priorityLevels: [none, high, shouty] })).toEqual({
      ok: true,
      value: 16,
    });
    expect(parse("High", { priorityLevels: [none, high, shouty] })).toEqual({
      ok: true,
      value: 14,
    });

    const numeric = level(20, "14", 5);
    expect(parse("14", { priorityLevels: [none, high, numeric] })).toEqual({
      ok: true,
      value: 20,
    });

    expect(parse("", {})).toEqual({ ok: true, value: null });
    expect(parse("", { required: true })).toEqual({
      ok: false,
      error: "Required",
    });
  });

  it("round-trips every scale level through format/parse and preserves unknown ids", () => {
    for (const each of scale.priorityLevels!) {
      expect(parse(format(each.id, scale), scale)).toEqual({
        ok: true,
        value: each.id,
      });
    }
    expect(format(99, scale)).toBe("99");
  });

  it("optimisticPatch attaches the matching level object and ignores unknown ids", () => {
    expect(optimisticPatch("14", scale)).toEqual({
      priorityId: 14,
      priority: high,
    });
    expect(optimisticPatch(null, scale)).toEqual({});
    expect(optimisticPatch(99, scale)).toEqual({});
  });
});

describe("priority editor and draft input", () => {
  it("commits picked levels without cancelling and cancels on Escape", () => {
    const { onCommit, onCancel } = renderEditor(12);
    pick("High");
    expect(onCommit).toHaveBeenCalledWith(14);
    expect(onCancel).not.toHaveBeenCalled();

    cleanup();
    const esc = renderEditor(12);
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
    expect(esc.onCancel).toHaveBeenCalledTimes(1);
    expect(esc.onCommit).not.toHaveBeenCalled();
  });

  it("stops keydown propagation from leaking to a parent grid handler", () => {
    const parentKeyDown = mock();
    render(
      <div onKeyDown={parentKeyDown}>
        <Editor value={12} config={scale} onCommit={mock()} onCancel={mock()} />
      </div>
    );
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
    expect(parentKeyDown).not.toHaveBeenCalled();
  });

  it("preselects from keyboard seed, commits on Enter even when value unchanged, and falls back to current level", () => {
    const { onCommit, onCancel } = renderEditor(14, "h");
    expect(screen.getByRole("combobox").textContent).toBe("High");
    const option = screen.getByRole("option", { name: "High" });
    fireEvent.keyDown(option, { key: "Enter" });
    fireEvent.keyUp(option, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledWith(14);
    expect(onCancel).not.toHaveBeenCalled();

    cleanup();
    renderEditor(12, "z");
    expect(screen.getByRole("combobox").textContent).toBe("Low");
  });

  it("draft input resolves group-seeded ids and reports picked names, while Display falls back to unknown ids", () => {
    const onChange = mock();
    render(
      <DraftInput
        raw="14"
        config={scale}
        onChange={onChange}
        invalid={false}
        id="priority"
      />,
      { wrapper: MotionProvider }
    );
    const trigger = screen.getByRole("combobox");
    expect(trigger.textContent).toBe("High");
    fireEvent.click(trigger);
    pick("Urgent");
    expect(onChange).toHaveBeenCalledWith("Urgent");

    cleanup();
    render(<Display value={99} config={scale} />);
    expect(screen.getByText("99")).toBeTruthy();
  });
});
