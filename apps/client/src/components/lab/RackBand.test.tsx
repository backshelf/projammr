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

  it("sets a readable min-w-24 floor on the filter select trigger and allows wrapping in narrow containers", () => {
    const { container } = render(
      <RackBand
        index={0}
        band={{ kind: "highShelf", hz: 8000, gainDb: 2, q: 0.7 }}
        onChange={mock()}
      />
    );

    const trigger = screen.getByRole("combobox", { name: "Band 1 filter" });
    expect(trigger.className).toContain("min-w-24");
    expect(trigger.className).not.toContain("min-w-0");
    expect((container.firstElementChild as HTMLElement).className).toContain(
      "flex-wrap"
    );
  });

  it("clamps cleared or out-of-range Hz, Q, and gain values to DSP domain bounds before emitting onChange", () => {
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

    fireEvent.change(hz, { target: { value: "" } });
    fireEvent.change(q, { target: { value: "" } });
    fireEvent.change(hz, { target: { value: "999999" } });
    fireEvent.change(gain, { target: { value: "999" } });

    expect(onChange.mock.calls[0]?.[0].hz).toBeGreaterThanOrEqual(20);
    expect(onChange.mock.calls[1]?.[0].q).toBeGreaterThan(0);
    expect(onChange.mock.calls[2]?.[0].hz).toBeLessThanOrEqual(20000);
    expect(onChange.mock.calls[3]?.[0].gainDb).toBeLessThanOrEqual(24);
  });

  it("widens hz, gainDb, and q inputs to a fluid 3-column grid on phones while keeping desktop column widths", () => {
    render(
      <RackBand
        index={0}
        band={{ kind: "peaking", hz: 12000, gainDb: -12.5, q: 10.0 }}
        onChange={mock()}
      />
    );

    const hz = screen.getByLabelText("Band 1 frequency in hertz");
    const gain = screen.getByLabelText("Band 1 gain in decibels");
    const q = screen.getByLabelText("Band 1 Q");

    expect(hz.className).toContain("w-20");
    expect(gain.className).toContain("w-16");
    expect(q.className).toContain("w-16");
    for (const input of [hz, gain, q]) {
      expect(input.className).toContain("phone:w-full");
      expect(input.className).toContain("phone:min-w-0");
      expect(input.className).not.toContain("phone:w-16");
    }

    const inputsGroup = hz.parentElement as HTMLElement;
    expect(inputsGroup.className).toContain("phone:grid");
    expect(inputsGroup.className).toContain("phone:w-full");
    expect(inputsGroup.className).toContain("phone:grid-cols-3");
  });
});
