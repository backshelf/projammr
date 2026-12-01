import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { EdgeBarcode } from "./edge-barcode";

afterEach(cleanup);

describe("EdgeBarcode", () => {
  it("renders flush rectangular vertical bars from y=0 with uniform height and hover-only digits", () => {
    const { container } = render(
      <EdgeBarcode value="036000291452" kind="UPC" />
    );
    const svg = container.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("fill")).toBe("currentColor");
    expect(svg?.getAttribute("shape-rendering")).toBe("crispEdges");

    expect(svg?.getAttribute("height")).toBe("52");

    const rects = [...container.querySelectorAll("rect")];
    expect(rects.length).toBeGreaterThan(20);
    for (const rect of rects) {
      expect(rect.getAttribute("y")).toBe("0");
      expect(rect.getAttribute("height")).toBe("52");
    }
    expect(container.querySelector("line")).toBeNull();

    const label = container.querySelector('[data-slot="edge-barcode-label"]');
    expect(label?.textContent).toBe("0 36000 29145 2");
    expect(label?.className).toContain("opacity-0");
    expect(label?.className).toContain("fine:group-hover:opacity-100");
    expect(label?.className).toContain("group-focus-visible:opacity-100");
    expect(label?.className).not.toContain("bg-");
  });

  it("copies the encoded value on click and announces confirmation", async () => {
    const writeText = mock(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const onCopied = mock(() => {});
    const { getByRole } = render(
      <EdgeBarcode value="USRC17607839" kind="ISRC" onCopied={onCopied} />
    );

    fireEvent.click(getByRole("button"));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("USRC17607839");
      expect(onCopied).toHaveBeenCalledWith("USRC17607839");
    });
  });

  it("calls onEdit instead of copying when an edit handler is supplied", () => {
    const onEdit = mock(() => {});
    const { getByRole } = render(
      <EdgeBarcode value="COL-0001" kind="Catalogue" onEdit={onEdit} />
    );

    fireEvent.click(getByRole("button"));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it("expands compact coarse touch target and shows transient COPIED feedback when showDigits is false", async () => {
    const writeText = mock(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const onCopied = mock(() => {});
    const { container, getByRole } = render(
      <EdgeBarcode
        value="TRK-0042"
        kind="Track"
        compact
        showDigits={false}
        onCopied={onCopied}
      />
    );

    const button = getByRole("button");
    expect(button.classList.contains("coarse:min-h-11")).toBe(true);
    expect(button.classList.contains("coarse:min-w-11")).toBe(true);
    expect(container.textContent).not.toContain("TRK-0042");
    expect(container.textContent).not.toContain("COPIED");

    fireEvent.click(button);
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("TRK-0042");
      expect(onCopied).toHaveBeenCalledWith("TRK-0042");
      expect(container.textContent).toContain("COPIED");
    });
  });
});
