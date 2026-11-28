import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { SETTINGS } from "@workspace/settings";
import { RACK_DEFAULT } from "@workspace/settings/groups/lab";
import { LabSpeedRangeControl } from "./lab-speed-range";
import type { LabRange } from "./lab-range-control";

afterEach(cleanup);

const definition = SETTINGS["lab.speedRange"] as unknown as Parameters<
  typeof LabSpeedRangeControl
>[0]["definition"];

function renderControl(value: LabRange, onChange = mock()) {
  render(
    <LabSpeedRangeControl
      definition={definition}
      value={value}
      onChange={onChange}
      disabled={false}
      id="lab-speed-range"
    />
  );
  return onChange;
}

describe("LabSpeedRangeControl", () => {
  it("expands RACK_DEFAULT to full bounds, writes a clamped range on edit, and resets to RACK_DEFAULT", () => {
    const onChange = mock();
    renderControl(RACK_DEFAULT, onChange);
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();

    const minThumb = screen.getByRole("slider", { name: "Minimum speed" });
    minThumb.focus();
    minThumb.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })
    );
    expect(onChange).toHaveBeenCalledWith({ min: 0.51, max: 2 });
    cleanup();

    const onReset = mock();
    renderControl({ min: 0.8, max: 1.5 }, onReset);
    screen.getByRole("button", { name: "Reset" }).click();
    expect(onReset).toHaveBeenCalledWith(RACK_DEFAULT);
  });
});
