import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { IconButton } from "./icon-button";

afterEach(cleanup);

describe("IconButton coarse-pointer halo", () => {
  it("applies the 8px coarse halo to default-size icon and play buttons", () => {
    render(
      <>
        <IconButton aria-label="Default icon" />
        <IconButton variant="play" aria-label="Default play" />
      </>
    );

    const iconBtn = screen.getByRole("button", { name: "Default icon" });
    const playBtn = screen.getByRole("button", { name: "Default play" });

    for (const btn of [iconBtn, playBtn]) {
      expect(btn.className).toContain("coarse:after:absolute");
      expect(btn.className).toContain("coarse:after:-inset-2");
      expect(btn.className).toContain("coarse:after:content-['']");
    }
  });

  it("omits the coarse halo from touch-sized and hero buttons that already meet 44px", () => {
    render(
      <>
        <IconButton size="touch" aria-label="Touch icon" />
        <IconButton variant="play" size="touch" aria-label="Touch play" />
        <IconButton variant="hero" aria-label="Hero play" />
        <IconButton variant="hero" size="touch" aria-label="Hero touch play" />
      </>
    );

    const buttons = [
      screen.getByRole("button", { name: "Touch icon" }),
      screen.getByRole("button", { name: "Touch play" }),
      screen.getByRole("button", { name: "Hero play" }),
      screen.getByRole("button", { name: "Hero touch play" }),
    ];

    for (const btn of buttons) {
      expect(btn.className).not.toContain("coarse:after:-inset-2");
      expect(btn.className).not.toContain("coarse:after:absolute");
    }
  });
});
