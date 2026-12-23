import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { Button } from "./button";
import { Checkbox } from "./checkbox";

afterEach(cleanup);

describe("Button pointer hit targets", () => {
  it("expands xs and icon-xs to 24px on fine pointers while keeping 44px coarse overrides", () => {
    render(
      <>
        <Button size="xs">Compact</Button>
        <Button size="icon-xs" aria-label="Tiny">
          ×
        </Button>
        <Button size="icon-sm" aria-label="Small">
          ×
        </Button>
      </>
    );

    const compact = screen.getByRole("button", { name: "Compact" });
    const tiny = screen.getByRole("button", { name: "Tiny" });
    const small = screen.getByRole("button", { name: "Small" });
    expect(compact.className).toContain("hit-target-24");
    expect(compact.className).toContain("coarse:min-h-11");
    expect(tiny.className).toContain("hit-target-24");
    expect(tiny.className).toContain("coarse:after:-inset-3");
    expect(small.className).toContain("coarse:after:-inset-2.5");
  });
});

describe("Checkbox coarse touch targets", () => {
  it("expands native checkbox hit area to 44px on coarse pointers", () => {
    render(<Checkbox aria-label="Select row" />);
    const box = screen.getByRole("checkbox", { name: "Select row" });
    expect(box.className).toContain("relative");
    expect(box.className).toContain("coarse:after:-inset-3.5");
  });
});
