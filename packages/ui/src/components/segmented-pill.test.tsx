import { SegmentedPill } from "@workspace/ui/components/segmented-pill";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

afterEach(cleanup);

const OPTIONS = [
  { value: "a", label: "A" },
  { value: "b", label: "B" },
] as const;

describe("SegmentedPill", () => {
  it("exposes accessible group, tracks aria-pressed, and only fires onValueChange for inactive options", () => {
    const onValueChange = mock();
    render(
      <SegmentedPill
        options={[...OPTIONS]}
        value={"a"}
        onValueChange={onValueChange}
        aria-label={"Side"}
      />
    );

    expect(screen.getByRole("group", { name: "Side" })).not.toBeNull();
    const [a, b] = screen.getAllByRole("button");
    expect(a!.getAttribute("aria-pressed")).toBe("true");
    expect(b!.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(a!);
    expect(onValueChange).not.toHaveBeenCalled();

    fireEvent.click(b!);
    expect(onValueChange).toHaveBeenCalledWith("b");
  });

  it("disables every option and ignores clicks when disabled", () => {
    const onValueChange = mock();
    render(
      <SegmentedPill
        options={[...OPTIONS]}
        value={"a"}
        onValueChange={onValueChange}
        aria-label={"Side"}
        disabled
      />
    );

    const buttons = screen.getAllByRole("button");
    for (const button of buttons) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
    fireEvent.click(buttons[1]!);
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("keeps toggle items single-line, non-shrinking, and 44x44px on coarse pointers", () => {
    render(
      <SegmentedPill
        options={[
          { value: "booth", label: "Booth" },
          { value: "room", label: "Room" },
          { value: "hall", label: "Hall" },
          { value: "club", label: "Club" },
        ]}
        value={"room"}
        onValueChange={() => {}}
        aria-label={"Reverb preset"}
      />
    );

    const group = screen.getByRole("group", { name: "Reverb preset" });
    expect(group.className).toContain("max-w-full");
    expect(group.className).toContain("overflow-x-auto");

    for (const button of screen.getAllByRole("button")) {
      expect(button.className).toContain("whitespace-nowrap");
      expect(button.className).toContain("shrink-0");
      expect(button.className).toContain("coarse:min-h-11");
      expect(button.className).toContain("coarse:min-w-11");
    }
  });
});
