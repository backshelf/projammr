import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { Stamp } from "./compose-ui";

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
