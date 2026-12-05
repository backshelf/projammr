import { HeightReveal } from "@workspace/ui/components/height-reveal";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

afterEach(cleanup);

const panel = () =>
  document.querySelector<HTMLElement>("[data-slot=height-reveal]")!;

describe("HeightReveal", () => {
  it("mounts children on open and sets inert while closed", () => {
    const { rerender } = render(<HeightReveal open={false}>Rack</HeightReveal>);
    expect(screen.queryByText("Rack")).toBeNull();
    expect(panel().hasAttribute("inert")).toBe(true);

    rerender(<HeightReveal open>Rack</HeightReveal>);
    expect(screen.getByText("Rack")).toBeDefined();
    expect(panel().hasAttribute("data-open")).toBe(true);
    expect(panel().hasAttribute("inert")).toBe(false);
  });

  it("unmounts children only after the panel's own grid-template-rows transition ends", () => {
    const { rerender } = render(
      <HeightReveal open>
        <span data-testid="inner">Rack</span>
      </HeightReveal>
    );
    rerender(
      <HeightReveal open={false}>
        <span data-testid="inner">Rack</span>
      </HeightReveal>
    );

    fireEvent.transitionEnd(screen.getByTestId("inner"), {
      propertyName: "grid-template-rows",
    });
    expect(screen.getByTestId("inner")).toBeDefined();

    fireEvent.transitionEnd(panel(), { propertyName: "grid-template-rows" });
    expect(screen.queryByTestId("inner")).toBeNull();
  });

  it("unmounts children immediately when closed inside a display: none ancestor where transitionend cannot fire", () => {
    const { rerender } = render(
      <div style={{ display: "none" }}>
        <HeightReveal open>
          <span data-testid="hidden-inner">Rack</span>
        </HeightReveal>
      </div>
    );
    expect(screen.getByTestId("hidden-inner")).toBeDefined();

    rerender(
      <div style={{ display: "none" }}>
        <HeightReveal open={false}>
          <span data-testid="hidden-inner">Rack</span>
        </HeightReveal>
      </div>
    );
    expect(screen.queryByTestId("hidden-inner")).toBeNull();
  });
});
