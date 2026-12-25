import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { Stamp, StampRefresh } from "./compose-ui";

afterEach(cleanup);

describe("Stamp", () => {
  it("keeps inline pill shape while adding a 44px coarse pointer touch halo", () => {
    render(<Stamp>At 0:42</Stamp>);
    const stamp = screen.getByRole("button", { name: "At 0:42" });
    expect(stamp.className).toContain("relative");
    expect(stamp.className).toContain("art-chip");
    expect(stamp.className).toContain("hover:art-chip-hover");
    expect(stamp.className).toContain("focus-visible:focus-ring");
    expect(stamp.className).toContain("coarse:after:-inset-y-3.5");
  });
});

describe("StampRefresh", () => {
  it("renders a hairline pill with tabular numerals, visible focus ring, and 44px coarse touch target", () => {
    render(<StampRefresh>Stamp 1:48</StampRefresh>);
    const button = screen.getByRole("button", { name: "Stamp 1:48" });
    expect(button.className).toContain("tabular-nums");
    expect(button.className).toContain("coarse:min-h-11");
    expect(button.className).toContain("focus-visible:focus-ring");
  });
});
