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
});
