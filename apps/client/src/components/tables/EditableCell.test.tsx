import EditableCell, {
  type EditableCellProps,
} from "@/components/tables/EditableCell";
import type { CellValue } from "@/components/tables/generic-table-types";
import { HIGH, SEEDED_SCALE } from "@/fields/priority-fixture";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

afterEach(cleanup);

const mount = (props: Partial<EditableCellProps> = {}) => {
  const onSave = mock<(value: CellValue) => Promise<boolean>>(async () => true);
  const onEditEnd = mock();
  render(
    <EditableCell
      value="Kick"
      config={{ type: "text" }}
      isEditing
      onSave={onSave}
      onEditEnd={onEditEnd}
      {...props}
    />
  );
  return { onSave, onEditEnd };
};

const enterText = async (text: string) => {
  const input = screen.getByRole("textbox") as HTMLInputElement;
  fireEvent.change(input, { target: { value: text } });
  await act(async () => {
    fireEvent.keyDown(input, { key: "Enter" });
  });
  return input;
};

describe("EditableCell", () => {
  it("parses and saves text, numbers, and allowed blanks, then exits edit mode", async () => {
    const text = mount();
    await enterText("  Snare ");
    expect(text.onSave).toHaveBeenCalledWith("Snare");
    expect(text.onEditEnd).toHaveBeenCalledTimes(1);
    cleanup();

    const num = mount({ value: 4, config: { type: "number" } });
    await enterText("12");
    expect(num.onSave).toHaveBeenCalledWith(12);
    cleanup();

    const blank = mount();
    await enterText("");
    expect(blank.onSave).toHaveBeenCalledWith(null);
  });

  it("blocks invalid and empty required values with an alert without saving", async () => {
    const badNum = mount({ value: 4, config: { type: "number" } });
    await enterText("abc");
    expect(screen.getByRole("alert").textContent).toBe("Must be a number");
    expect(badNum.onSave).not.toHaveBeenCalled();
    expect(badNum.onEditEnd).not.toHaveBeenCalled();
    cleanup();

    const req = mount({ config: { type: "text", required: true } });
    await enterText("");
    expect(screen.getByRole("alert").textContent).toBe("Required");
    expect(req.onSave).not.toHaveBeenCalled();
  });

  it("stays in edit mode with the rejected draft on failed save and allows retrying", async () => {
    const onSave = mock<(value: CellValue) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const { onEditEnd } = mount({ onSave });

    await enterText("Snare");
    expect(screen.getByRole("alert").textContent).toBe(
      "Save failed — try again"
    );
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe(
      "Snare"
    );
    expect(onEditEnd).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    });
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onEditEnd).toHaveBeenCalledTimes(1);
  });

  it("cancels on Escape without saving", () => {
    const { onSave, onEditEnd } = mount();
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(onEditEnd).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("saves and forwards directional advance on Tab and Shift+Tab, and commits changed drafts on blur", async () => {
    const next = mount();
    const nextInput = screen.getByRole("textbox") as HTMLInputElement;
    fireEvent.change(nextInput, { target: { value: "Snare" } });
    await act(async () => {
      fireEvent.keyDown(nextInput, { key: "Tab" });
    });
    expect(next.onSave).toHaveBeenCalledWith("Snare");
    expect(next.onEditEnd).toHaveBeenCalledWith("next");
    cleanup();

    const prev = mount();
    const prevInput = screen.getByRole("textbox") as HTMLInputElement;
    fireEvent.change(prevInput, { target: { value: "Clap" } });
    await act(async () => {
      fireEvent.keyDown(prevInput, { key: "Tab", shiftKey: true });
    });
    expect(prev.onSave).toHaveBeenCalledWith("Clap");
    expect(prev.onEditEnd).toHaveBeenCalledWith("previous");
    cleanup();

    const blurredChanged = mount();
    const blurInput = screen.getByRole("textbox") as HTMLInputElement;
    fireEvent.change(blurInput, { target: { value: "Rim" } });
    await act(async () => {
      fireEvent.blur(blurInput);
    });
    expect(blurredChanged.onSave).toHaveBeenCalledWith("Rim");
    expect(blurredChanged.onEditEnd).toHaveBeenCalledTimes(1);
    cleanup();

    const blurredUnchanged = mount();
    await act(async () => {
      fireEvent.blur(screen.getByRole("textbox"));
    });
    expect(blurredUnchanged.onSave).not.toHaveBeenCalled();
    expect(blurredUnchanged.onEditEnd).toHaveBeenCalledTimes(1);
  });

  it("prefers column display, falls back to kind Display or formatted value, and renders a dash for null", () => {
    mount({ isEditing: false, display: <a href="/t/1">Kick</a> });
    expect(screen.getByRole("link").textContent).toBe("Kick");
    expect(screen.queryByRole("textbox")).toBeNull();
    cleanup();

    mount({
      isEditing: false,
      value: HIGH.id,
      config: { type: "priority", priorityLevels: SEEDED_SCALE },
    });
    expect(screen.getByText("High")).toBeTruthy();
    cleanup();

    mount({ isEditing: false, value: 7, config: { type: "number" } });
    expect(screen.getByText("7")).toBeTruthy();
    cleanup();

    mount({ isEditing: false, value: null, display: <a href="/t/1">Kick</a> });
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
