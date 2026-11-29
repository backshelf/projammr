import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { Logo } from "./logo";
import { LOGO } from "@workspace/ui/lib/logo-paths";

afterEach(cleanup);

describe("Logo (R3 Registration P)", () => {
  it("renders a plain svg with the canonical R3 paths and evenodd fillRule", () => {
    const { container } = render(<Logo />);
    const svg = container.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("viewBox")).toBe(LOGO.viewBox);
    expect(svg?.getAttribute("aria-hidden")).toBe("true");

    const paths = container.querySelectorAll("path");
    expect(paths.length).toBe(2);
    expect(paths[0]?.getAttribute("fill-rule")).toBe("evenodd");
  });

  it("drops aria-hidden when given an accessible label", () => {
    const { container } = render(<Logo aria-label="Projammr" />);
    const svg = container.querySelector("svg");
    expect(svg?.getAttribute("aria-label")).toBe("Projammr");
    expect(svg?.getAttribute("aria-hidden")).toBeNull();
  });
});
