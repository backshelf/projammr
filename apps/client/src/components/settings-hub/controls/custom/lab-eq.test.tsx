import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { SETTINGS } from "@workspace/settings";
import { RACK_DEFAULT, type RackDefault } from "@workspace/settings/groups/lab";
import { DEFAULT_LAB, type EqBand } from "@/lib/dsp/lab-settings";
import { LabEqControl } from "./lab-eq";

afterEach(cleanup);

type EqValue = { on: boolean; bands: EqBand[] } | RackDefault;

const definition = SETTINGS["lab.eqPreset"] as unknown as Parameters<
  typeof LabEqControl
>[0]["definition"];

function renderControl(value: EqValue, onChange = mock(), disabled = false) {
  render(
    <LabEqControl
      definition={definition}
      value={value}
      onChange={onChange}
      disabled={disabled}
      id="lab-eq"
    />
  );
  return onChange;
}

describe("LabEqControl", () => {
  it("materializes the full bands object on first edit from rack default, and resets to RACK_DEFAULT", () => {
    const onChange = mock();
    renderControl(RACK_DEFAULT, onChange);
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();

    const band2 = screen.getByRole("slider", { name: "EQ band 2" });
    band2.focus();
    band2.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })
    );
    const [written] = onChange.mock.calls.at(-1)!;
    expect(written.on).toBe(DEFAULT_LAB.rack.eq.on);
    expect(written.bands[1].gainDb).not.toBe(
      DEFAULT_LAB.rack.eq.bands[1]!.gainDb
    );
    expect(written.bands[0]).toEqual(DEFAULT_LAB.rack.eq.bands[0]);
    expect(written.bands.slice(2)).toEqual(DEFAULT_LAB.rack.eq.bands.slice(2));
    cleanup();

    const onReset = mock();
    renderControl({ ...DEFAULT_LAB.rack.eq, on: true }, onReset);
    screen.getByRole("button", { name: "Reset" }).click();
    expect(onReset).toHaveBeenCalledWith(RACK_DEFAULT);
  });

  it("renders no enabled input or drag handle and ignores interaction while disabled", () => {
    const onChange = mock();
    renderControl({ ...DEFAULT_LAB.rack.eq, on: true }, onChange, true);
    for (const input of screen.getAllByRole("spinbutton")) {
      expect((input as HTMLInputElement).disabled).toBe(true);
    }
    for (const button of screen.getAllByRole("button")) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
    const handle = screen.getByRole("slider", { name: "EQ band 2" });
    expect(handle.getAttribute("aria-disabled")).toBe("true");
    expect(handle.getAttribute("tabindex")).toBeNull();
    handle.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })
    );
    fireEvent.pointerDown(handle);
    fireEvent.pointerMove(handle, { clientX: 10, clientY: 10 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("folds the 8 bands behind a disclosure on mobile viewports", () => {
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    try {
      renderControl({ ...DEFAULT_LAB.rack.eq, on: true });

      const disclosure = screen.getByRole("button", { name: "Bands (8)" });
      expect(disclosure.getAttribute("aria-expanded")).toBe("false");
      expect(screen.queryAllByRole("spinbutton")).toHaveLength(0);

      fireEvent.click(disclosure);
      expect(disclosure.getAttribute("aria-expanded")).toBe("true");
      expect(screen.getAllByRole("spinbutton").length).toBeGreaterThan(0);
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: originalWidth,
      });
    }
  });
});
