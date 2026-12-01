import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { Button } from "./button";
import { Checkbox } from "./checkbox";

afterEach(cleanup);

describe("Button coarse touch targets", () => {
  it("expands icon-xs and icon-sm halos to reach 44px on coarse pointers", () => {
    render(
      <>
        <Button size="icon-xs" aria-label="Tiny">
          ×
        </Button>
        <Button size="icon-sm" aria-label="Small">
          ×
        </Button>
      </>
    );

    const tiny = screen.getByRole("button", { name: "Tiny" });
    const small = screen.getByRole("button", { name: "Small" });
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
