import { Spinner } from "@workspace/ui/components/spinner";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

afterEach(cleanup);

describe("Spinner", () => {
  it("renders a loading status indicator that disables spin under reduced motion", () => {
    const { container } = render(<Spinner />);
    const svg = container.querySelector('[data-slot="spinner"]');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("role")).toBe("status");
    expect(svg?.getAttribute("aria-label")).toBe("Loading");
    expect(svg?.getAttribute("aria-hidden")).toBeNull();
    expect(svg?.getAttribute("class")).toContain("animate-spin");
    expect(svg?.getAttribute("class")).toContain("motion-reduce:animate-none");
  });

  it("omits role=status and aria-label when aria-hidden is set for decorative/in-button use", () => {
    const { container } = render(
      <button type="button">
        <Spinner aria-hidden />
        Saving
      </button>
    );
    const svg = container.querySelector('[data-slot="spinner"]');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
    expect(svg?.getAttribute("role")).toBeNull();
    expect(svg?.getAttribute("aria-label")).toBeNull();
  });

  it("also strips status semantics when aria-hidden='true' string is passed", () => {
    const { container } = render(<Spinner aria-hidden="true" />);
    const svg = container.querySelector('[data-slot="spinner"]');
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
    expect(svg?.getAttribute("role")).toBeNull();
    expect(svg?.getAttribute("aria-label")).toBeNull();
  });
});
