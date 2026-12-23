import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { SETTINGS } from "@workspace/settings";
import { DEFAULT_LAB, type CompSettings } from "@/lib/dsp/lab-settings";
import { LabCompressorControl } from "./lab-compressor";

afterEach(cleanup);

const definition = SETTINGS["lab.compressor"] as unknown as Parameters<
  typeof LabCompressorControl
>[0]["definition"];

function renderControl(
  value: CompSettings | null,
  onChange = mock(),
  disabled = false
) {
  render(
    <LabCompressorControl
      definition={definition}
      value={value}
      onChange={onChange}
      disabled={disabled}
      id="lab-compressor"
    />
  );
  return onChange;
}

describe("LabCompressorControl", () => {
  it("uses fluid max-w-80 sizing and marks itself as a wide control", () => {
    renderControl(null);

    const group = screen.getByRole("group");
    const classes = group.className.split(/\s+/);
    expect(group.hasAttribute("data-wide-control")).toBe(true);
    expect(classes).toContain("w-full");
    expect(classes).toContain("max-w-80");
    expect(classes).not.toContain("w-80");
  });

  it("resets to null when customized", () => {
    const onReset = mock();
    renderControl({ ...DEFAULT_LAB.rack.comp, on: true }, onReset);
    screen.getByRole("button", { name: "Reset" }).click();
    expect(onReset).toHaveBeenCalledWith(null);
  });
});
