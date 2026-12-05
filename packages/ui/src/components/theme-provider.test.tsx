import { afterEach, describe, expect, it, mock } from "bun:test";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { useThemeHotkey } from "./theme-provider";

function Hotkey({ toggle }: { toggle: () => void }) {
  useThemeHotkey(toggle);
  return <input aria-label="field" />;
}

afterEach(cleanup);

describe("useThemeHotkey", () => {
  it("toggles on bare d/D and cleans up on unmount", () => {
    const toggle = mock();
    const { unmount } = render(<Hotkey toggle={toggle} />);
    fireEvent.keyDown(window, { key: "d" });
    fireEvent.keyDown(window, { key: "D" });
    expect(toggle).toHaveBeenCalledTimes(2);

    unmount();
    fireEvent.keyDown(window, { key: "d" });
    expect(toggle).toHaveBeenCalledTimes(2);
  });

  it("ignores modifiers, repeats, prevented events, typing in inputs, and other keys", () => {
    const toggle = mock();
    const { getByLabelText } = render(<Hotkey toggle={toggle} />);
    fireEvent.keyDown(window, { key: "d", metaKey: true });
    fireEvent.keyDown(window, { key: "d", ctrlKey: true });
    fireEvent.keyDown(window, { key: "d", altKey: true });
    fireEvent.keyDown(window, { key: "D", shiftKey: true });
    fireEvent.keyDown(window, { key: "d", repeat: true });
    fireEvent.keyDown(getByLabelText("field"), { key: "d" });
    fireEvent.keyDown(window, { key: "e" });

    const handled = new KeyboardEvent("keydown", {
      key: "d",
      cancelable: true,
    });
    handled.preventDefault();
    window.dispatchEvent(handled);

    expect(toggle).not.toHaveBeenCalled();
  });
});
