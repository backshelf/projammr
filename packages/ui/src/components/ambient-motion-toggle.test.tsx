import { APPEARANCE } from "@workspace/settings/appearance";
import { AmbientMotionToggle } from "@workspace/ui/components/ambient-motion-toggle";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

const root = document.documentElement;

afterEach(() => {
  cleanup();
  root.removeAttribute(APPEARANCE.ambient.attribute);
});

describe("AmbientMotionToggle", () => {
  it("toggles data-ambient='off' on <html>, updates aria-pressed, and invokes onToggle", async () => {
    const onToggle = mock();
    render(<AmbientMotionToggle onToggle={onToggle} />);

    const button = screen.getByRole("button", { name: "Pause ambient motion" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(button.getAttribute("title")).toBe("Pause ambient motion");
    expect(root.getAttribute("data-ambient")).toBeNull();

    fireEvent.click(button);
    await waitFor(() =>
      expect(button.getAttribute("aria-pressed")).toBe("true")
    );
    expect(root.getAttribute("data-ambient")).toBe("off");
    expect(button.getAttribute("title")).toBe("Resume ambient motion");
    expect(onToggle).toHaveBeenLastCalledWith("off");

    fireEvent.click(button);
    await waitFor(() =>
      expect(button.getAttribute("aria-pressed")).toBe("false")
    );
    expect(root.getAttribute("data-ambient")).toBeNull();
    expect(button.getAttribute("title")).toBe("Pause ambient motion");
    expect(onToggle).toHaveBeenLastCalledWith("on");
  });

  it("reflects pre-existing and external data-ambient='off' mutations on <html>", async () => {
    root.setAttribute("data-ambient", "off");
    render(<AmbientMotionToggle />);

    const button = screen.getByRole("button", { name: "Pause ambient motion" });
    expect(button.getAttribute("aria-pressed")).toBe("true");

    act(() => root.removeAttribute("data-ambient"));
    await waitFor(() =>
      expect(button.getAttribute("aria-pressed")).toBe("false")
    );
  });
});
