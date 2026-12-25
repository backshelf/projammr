import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import {
  expectLabelInName,
  getAccessibleName,
} from "@workspace/test/label-in-name";
import { KeyCapture } from "./key-capture";

afterEach(cleanup);

const WINDOW_MS = 30;
const wait = (ms: number) =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

function mount(chordWindowMs = WINDOW_MS) {
  const onCapture = mock<(combo: string) => void>();
  const onCancel = mock<() => void>();
  render(
    <KeyCapture
      apple={false}
      label="Next track"
      onCapture={onCapture}
      onCancel={onCancel}
      chordWindowMs={chordWindowMs}
      autoFocus
    />
  );
  return { field: screen.getByRole("button"), onCapture, onCancel };
}

describe("KeyCapture", () => {
  it("names itself for the command and takes focus when asked", () => {
    const { field } = mount();

    expect(getAccessibleName(field)).toBe("Press keys… for Next track");
    expectLabelInName(field);
    expect(document.activeElement).toBe(field);
  });

  it("captures shifted and Caps Lock letters as canonical shift+letter", () => {
    const { field, onCapture } = mount();

    fireEvent.keyDown(field, { key: "J", shiftKey: true });
    fireEvent.keyDown(field, { key: "K" });

    expect(onCapture.mock.calls).toEqual([["shift+j"], ["shift+k"]]);
  });

  it("captures a modifier combo, a digit and a named key at once", () => {
    const { field, onCapture } = mount(10_000);

    fireEvent.keyDown(field, { key: "k", metaKey: true });
    fireEvent.keyDown(field, { key: "1" });
    fireEvent.keyDown(field, { key: "ArrowDown" });

    expect(onCapture.mock.calls.map(([combo]) => combo)).toEqual([
      "mod+k",
      "1",
      "ArrowDown",
    ]);
  });

  it("announces a pending letter and makes a chord with a second press inside the window", async () => {
    const { field, onCapture } = mount(10_000);

    fireEvent.keyDown(field, { key: "g" });
    expect(onCapture).not.toHaveBeenCalled();
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe(
      "g, waiting for a second key"
    );
    expect(field.querySelector("kbd")?.textContent).toBe("G");
    expectLabelInName(field);
    expect(getAccessibleName(field)).toBe("G for Next track");
    fireEvent.keyDown(field, { key: "c" });

    expect(onCapture).toHaveBeenCalledTimes(1);
    expect(onCapture).toHaveBeenCalledWith("g c");
  });

  it("captures the bare letter when the window runs out", async () => {
    const { field, onCapture } = mount();

    fireEvent.keyDown(field, { key: "g" });
    expect(onCapture).not.toHaveBeenCalled();
    await wait(WINDOW_MS * 3);

    expect(onCapture).toHaveBeenCalledTimes(1);
    expect(onCapture).toHaveBeenCalledWith("g");
  });

  it("keeps waiting through a bare modifier while a letter is pending", () => {
    const { field, onCapture } = mount(10_000);

    fireEvent.keyDown(field, { key: "g" });
    fireEvent.keyDown(field, { key: "Shift", shiftKey: true });
    expect(onCapture).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: "C", shiftKey: true });

    expect(onCapture).toHaveBeenCalledWith("g shift+c");
  });

  it("ignores an auto-repeated keydown so a held letter is not a chord", () => {
    const { field, onCapture } = mount(10_000);

    fireEvent.keyDown(field, { key: "g" });
    fireEvent.keyDown(field, { key: "g", repeat: true });

    expect(onCapture).not.toHaveBeenCalled();
  });

  it("cancels on Escape (dropping any pending letter) and never captures it", async () => {
    const { field, onCapture, onCancel } = mount();

    fireEvent.keyDown(field, { key: "Escape" });
    fireEvent.keyDown(field, { key: "g" });
    fireEvent.keyDown(field, { key: "Escape" });
    await wait(WINDOW_MS * 3);

    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onCapture).not.toHaveBeenCalled();
  });

  it("captures nothing for a bare modifier, Caps Lock or a dead key", async () => {
    const { field, onCapture, onCancel } = mount();

    for (const key of ["Shift", "Control", "Meta", "Alt", "CapsLock", "Dead"]) {
      fireEvent.keyDown(field, { key });
    }
    await wait(WINDOW_MS * 3);

    expect(onCapture).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("consumes and defaultPrevents handled keys so the window keymap skips them", () => {
    const { field } = mount(10_000);
    const seen: boolean[] = [];
    const onWindow = (event: KeyboardEvent) =>
      seen.push(event.defaultPrevented);
    window.addEventListener("keydown", onWindow);

    // The window listener is the bubbling path the keymap listens on.
    expect(fireEvent.keyDown(field, { key: "Shift" })).toBe(false);
    expect(fireEvent.keyDown(field, { key: "k", metaKey: true })).toBe(false);
    expect(fireEvent.keyDown(field, { key: "Escape" })).toBe(false);
    window.removeEventListener("keydown", onWindow);

    expect(seen).toEqual([]);
  });

  it("lets Tab through so focus can leave", () => {
    const { field, onCapture, onCancel } = mount();

    expect(fireEvent.keyDown(field, { key: "Tab" })).toBe(true);
    expect(fireEvent.keyDown(field, { key: "Tab", shiftKey: true })).toBe(true);

    expect(onCapture).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("cancels and drops a pending letter when focus leaves", async () => {
    const { field, onCapture, onCancel } = mount();

    fireEvent.keyDown(field, { key: "g" });
    fireEvent.blur(field);
    await wait(WINDOW_MS * 3);

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCapture).not.toHaveBeenCalled();
  });
});
