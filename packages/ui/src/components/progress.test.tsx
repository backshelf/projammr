import { Progress } from "@workspace/ui/components/progress";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

afterEach(cleanup);

describe("Progress", () => {
  it("forwards value and max to ProgressPrimitive.Root and sets aria-valuenow / data-state", () => {
    const { container, rerender } = render(<Progress value={40} />);
    const bar = screen.getByRole("progressbar");
    const indicator = container.querySelector<HTMLElement>(
      '[data-slot="progress-indicator"]'
    )!;

    expect(bar.getAttribute("aria-valuenow")).toBe("40");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    expect(bar.getAttribute("data-state")).toBe("loading");
    expect(indicator.style.transform).toBe("translateX(-60%)");

    rerender(<Progress value={100} />);
    expect(bar.getAttribute("aria-valuenow")).toBe("100");
    expect(bar.getAttribute("data-state")).toBe("complete");
    expect(indicator.style.transform).toBe("translateX(-0%)");
  });

  it("clamps out-of-range values against max and handles indeterminate null/undefined", () => {
    const { container, rerender } = render(<Progress value={75} max={50} />);
    const bar = screen.getByRole("progressbar");
    const indicator = container.querySelector<HTMLElement>(
      '[data-slot="progress-indicator"]'
    )!;

    expect(bar.getAttribute("aria-valuenow")).toBe("50");
    expect(bar.getAttribute("aria-valuemax")).toBe("50");
    expect(indicator.style.transform).toBe("translateX(-0%)");

    rerender(<Progress value={-10} max={50} />);
    expect(bar.getAttribute("aria-valuenow")).toBe("0");
    expect(indicator.style.transform).toBe("translateX(-100%)");

    rerender(<Progress value={25} max={50} />);
    expect(bar.getAttribute("aria-valuenow")).toBe("25");
    expect(indicator.style.transform).toBe("translateX(-50%)");

    rerender(<Progress value={null} />);
    expect(bar.getAttribute("data-state")).toBe("indeterminate");
    expect(bar.getAttribute("aria-valuenow")).toBeNull();
  });
});
