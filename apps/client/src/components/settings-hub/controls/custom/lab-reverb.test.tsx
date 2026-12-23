import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { SETTINGS } from "@workspace/settings";
import { DEFAULT_LAB, type ReverbSettings } from "@/lib/dsp/lab-settings";
import { LabReverbControl } from "./lab-reverb";

afterEach(cleanup);

const definition = SETTINGS["lab.reverb"] as unknown as Parameters<
  typeof LabReverbControl
>[0]["definition"];

function renderControl(
  value: ReverbSettings | null,
  onChange = mock(),
  disabled = false
) {
  render(
    <LabReverbControl
      definition={definition}
      value={value}
      onChange={onChange}
      disabled={disabled}
      id="lab-reverb"
    />
  );
  return onChange;
}

describe("LabReverbControl", () => {
  it("writes the whole object on first edit from rack default and resets to null", () => {
    const onChange = mock();
    renderControl(null, onChange);
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();

    const wet = screen.getByRole("slider", { name: "Reverb amount" });
    wet.focus();
    wet.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })
    );
    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_LAB.rack.reverb,
      wet: DEFAULT_LAB.rack.reverb.wet + 0.01,
    });
    cleanup();

    const onReset = mock();
    renderControl({ ...DEFAULT_LAB.rack.reverb, on: true }, onReset);
    screen.getByRole("button", { name: "Reset" }).click();
    expect(onReset).toHaveBeenCalledWith(null);
  });

  it("renders no enabled control and ignores clicks while disabled", () => {
    const onChange = mock();
    renderControl({ ...DEFAULT_LAB.rack.reverb, on: true }, onChange, true);
    const buttons = screen.getAllByRole("button") as HTMLButtonElement[];
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button.disabled).toBe(true);
      button.click();
    }
    for (const slider of screen.getAllByRole("slider")) {
      expect(slider.getAttribute("aria-disabled") ?? "true").toBe("true");
    }
    expect(onChange).not.toHaveBeenCalled();
  });

  it("uses fluid max-w-80 sizing and marks itself as a wide control", () => {
    renderControl(null);

    const group = document.getElementById("lab-reverb") as HTMLElement;
    const classes = group.className.split(/\s+/);
    expect(group.hasAttribute("data-wide-control")).toBe(true);
    expect(classes).toContain("w-full");
    expect(classes).toContain("max-w-80");
    expect(classes).not.toContain("w-80");
  });
});
