import { afterEach, describe, expect, it, mock } from "bun:test";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { ThemeProvider, useTheme, useThemeHotkey } from "./theme-provider";

function Hotkey({ toggle }: { toggle: () => void }) {
  useThemeHotkey(toggle);
  return <input aria-label="field" />;
}

function ThemeProbe() {
  const { theme } = useTheme();
  return <span data-testid="theme">{theme}</span>;
}

afterEach(cleanup);

describe("ThemeProvider", () => {
  it("defaults bindThemeHotkey to false so bare d does not toggle the theme", () => {
    const { getByTestId } = render(
      <ThemeProvider defaultTheme="light" enableSystem={false}>
        <ThemeProbe />
      </ThemeProvider>
    );

    expect(getByTestId("theme").textContent).toBe("light");
    act(() => {
      fireEvent.keyDown(window, { key: "d" });
    });
    expect(getByTestId("theme").textContent).toBe("light");
  });

  it("toggles on bare d when bindThemeHotkey is explicitly enabled", () => {
    const { getByTestId } = render(
      <ThemeProvider bindThemeHotkey defaultTheme="light" enableSystem={false}>
        <ThemeProbe />
      </ThemeProvider>
    );

    expect(getByTestId("theme").textContent).toBe("light");
    act(() => {
      fireEvent.keyDown(window, { key: "d" });
    });
    expect(getByTestId("theme").textContent).toBe("dark");
  });
});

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
