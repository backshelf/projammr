import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { TOGGLE_PILL, TogglePill } from "./toggle-pill";

afterEach(cleanup);

describe("TogglePill", () => {
  it("applies focus-visible:focus-ring in default and pressed states", () => {
    render(
      <>
        <TogglePill>Unpressed</TogglePill>
        <TogglePill defaultPressed>Pressed</TogglePill>
      </>
    );

    const unpressed = screen.getByRole("button", { name: "Unpressed" });
    const pressed = screen.getByRole("button", { name: "Pressed" });

    expect(TOGGLE_PILL).toContain("focus-visible:focus-ring");
    expect(unpressed.className).toContain("focus-visible:focus-ring");
    expect(pressed.className).toContain("focus-visible:focus-ring");
    expect(pressed.getAttribute("aria-pressed")).toBe("true");
  });
});
