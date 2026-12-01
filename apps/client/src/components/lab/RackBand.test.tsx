import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { RackBand } from "@/components/lab/RackBand";

afterEach(cleanup);

describe("RackBand", () => {
  it("uses 16px (text-lead) on touch inputs so iOS Safari does not auto-zoom on focus", () => {
    const onChange = mock();
    render(
      <RackBand
        index={0}
        band={{ kind: "peaking", hz: 1000, gainDb: 3, q: 1.4 }}
        onChange={onChange}
      />
    );

    const hz = screen.getByLabelText("Band 1 frequency in hertz");
    const gain = screen.getByLabelText("Band 1 gain in decibels");
    const q = screen.getByLabelText("Band 1 Q");

    for (const input of [hz, gain, q]) {
      expect(input.className).toContain("text-lead");
      expect(input.className).toContain("coarse:text-lead");
      expect(input.className).toContain("coarse:h-11");
      expect(input.className).toContain("fine:text-micro");
    }

    fireEvent.change(hz, { target: { value: "2500" } });
    expect(onChange).toHaveBeenCalledWith({ hz: 2500 });
  });
});
