import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { PeekTitleEditor } from "./PeekTitleEditor";

afterEach(cleanup);

function renderEditor(
  onSave: (title: string) => Promise<boolean> = async () => true,
  title = "Blue Hour"
) {
  const save = mock(onSave);
  const onEnd = mock<() => void>();
  render(<PeekTitleEditor title={title} onSave={save} onEnd={onEnd} />);
  const input = screen.getByRole<HTMLInputElement>("textbox", {
    name: "Title",
  });
  return { input, save, onEnd };
}

const type = (input: HTMLInputElement, value: string) =>
  fireEvent.change(input, { target: { value } });

const press = async (input: HTMLInputElement, key: string) => {
  await act(async () => {
    fireEvent.keyDown(input, { key });
  });
};

describe("PeekTitleEditor", () => {
  it("focuses with the title selected and saves trimmed edits on Enter or blur", async () => {
    const first = renderEditor();
    expect(document.activeElement).toBe(first.input);
    expect(first.input.selectionStart).toBe(0);
    expect(first.input.selectionEnd).toBe("Blue Hour".length);

    type(first.input, "  Golden Hour  ");
    await press(first.input, "Enter");
    expect(first.save).toHaveBeenCalledWith("Golden Hour");
    expect(first.onEnd).toHaveBeenCalledTimes(1);
    cleanup();

    const blurred = renderEditor();
    type(blurred.input, "  Golden Hour  ");
    await act(async () => {
      fireEvent.blur(blurred.input);
    });
    expect(blurred.save).toHaveBeenCalledWith("Golden Hour");
    expect(blurred.onEnd).toHaveBeenCalledTimes(1);
  });

  it("cancels on Escape without saving, stops propagation to the sheet, and ignores the trailing blur", async () => {
    const { input, save, onEnd } = renderEditor();
    const reached = mock<() => void>();
    document.addEventListener("keydown", reached);

    type(input, "Golden Hour");
    await press(input, "Escape");
    fireEvent.blur(input);
    document.removeEventListener("keydown", reached);

    expect(save).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(reached).not.toHaveBeenCalled();
  });

  it("ends without saving when the trimmed title is unchanged", async () => {
    const { input, save, onEnd } = renderEditor();

    type(input, "  Blue Hour ");
    await press(input, "Enter");

    expect(save).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("blocks blank titles with an accessible alert and clears the error on edit", async () => {
    const { input, save, onEnd } = renderEditor();

    type(input, "   ");
    await press(input, "Enter");

    expect(screen.getByRole("alert").textContent).toBe("Title is required");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(save).not.toHaveBeenCalled();
    expect(onEnd).not.toHaveBeenCalled();

    type(input, "Golden Hour");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(input.getAttribute("aria-invalid")).toBe("false");
  });

  it("stays open with the draft on failed or thrown saves and allows retrying", async () => {
    let attempts = 0;
    const retried = renderEditor(async () => ++attempts > 1);
    type(retried.input, "Golden Hour");
    await press(retried.input, "Enter");

    expect(screen.getByRole("alert").textContent).toBe("Save failed");
    expect(retried.input.value).toBe("Golden Hour");
    expect(retried.onEnd).not.toHaveBeenCalled();

    await press(retried.input, "Enter");
    expect(retried.save).toHaveBeenCalledTimes(2);
    expect(retried.onEnd).toHaveBeenCalledTimes(1);
    cleanup();

    const thrown = renderEditor(async () => {
      throw new Error("offline");
    });
    type(thrown.input, "Golden Hour");
    await press(thrown.input, "Enter");
    expect(screen.getByRole("alert").textContent).toBe("Save failed");
    expect(thrown.onEnd).not.toHaveBeenCalled();
  });

  it("deduplicates saves while in flight and does not double-end if Escape happens mid-save", async () => {
    let finish: (saved: boolean) => void = () => {};
    const first = renderEditor(
      () => new Promise<boolean>((resolve) => (finish = resolve))
    );
    type(first.input, "Golden Hour");
    await press(first.input, "Enter");
    await press(first.input, "Enter");

    expect(first.save).toHaveBeenCalledTimes(1);
    expect(first.input.readOnly).toBe(true);
    await act(async () => finish(true));
    await waitFor(() => expect(first.onEnd).toHaveBeenCalledTimes(1));
    cleanup();

    let finishEsc: (saved: boolean) => void = () => {};
    const escaped = renderEditor(
      () => new Promise<boolean>((resolve) => (finishEsc = resolve))
    );
    type(escaped.input, "Golden Hour");
    await press(escaped.input, "Enter");
    await press(escaped.input, "Escape");
    await act(async () => finishEsc(true));
    expect(escaped.onEnd).toHaveBeenCalledTimes(1);
  });
});
