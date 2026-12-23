import { RackModule } from "@/components/lab/RackModule";
import { RackSliderRow } from "@/components/lab/RackSliderRow";
import { SegmentedPill } from "@workspace/ui/components/segmented-pill";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

afterEach(cleanup);

describe("RackModule and RackSliderRow", () => {
  it("wraps header controls and spaces stacked slider rows for 44px coarse touch halos", () => {
    render(
      <RackModule
        label="Verb"
        on
        onChange={() => {}}
        aside={
          <SegmentedPill
            aria-label="Reverb preset"
            options={[
              { value: "booth", label: "Booth" },
              { value: "room", label: "Room" },
              { value: "hall", label: "Hall" },
              { value: "club", label: "Club" },
            ]}
            value="room"
            onValueChange={() => {}}
          />
        }
      >
        <RackSliderRow
          label="Wet"
          aria-label="Reverb amount"
          value={[0.25]}
          min={0}
          max={1}
          step={0.01}
          display="25%"
        />
        <RackSliderRow
          label="Pre-delay"
          aria-label="Reverb pre-delay"
          value={[20]}
          min={0}
          max={100}
          step={1}
          display="20 ms"
        />
      </RackModule>
    );

    const toggle = screen.getByRole("button", { name: "Verb" });
    const header = toggle.parentElement as HTMLElement;
    expect(header.className).toContain("flex-wrap");
    expect(toggle.className).toContain("shrink-0");

    const wetLabel = screen.getByText("Wet");
    const sliderRow = wetLabel.parentElement as HTMLElement;
    const body = sliderRow.parentElement as HTMLElement;
    expect(sliderRow.className).toContain("coarse:min-h-11");
    expect(body.className).toContain("coarse:gap-3");
  });
});
