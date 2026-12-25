import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { ComparingSection } from "./ComparingSection";

afterEach(cleanup);

function History({ compareKey }: { compareKey: string | null }) {
  return (
    <>
      <button type="button">ruler</button>
      {compareKey && (
        <ComparingSection compareKey={compareKey}>
          <button type="button">picker</button>
        </ComparingSection>
      )}
      <ol>
        <li data-compare-end="to">
          <a href="#compare">Compare 40</a>
        </li>
        <li>
          <a href="#compare">Compare 31</a>
        </li>
      </ol>
    </>
  );
}

describe("ComparingSection", () => {
  it("takes the reader from the log row they pressed to the comparison, and back", () => {
    const scrolled = spyOn(Element.prototype, "scrollIntoView");
    try {
      const { rerender } = render(<History compareKey={null} />);
      screen.getByText("Compare 40").focus();
      rerender(<History compareKey="31:40" />);

      const section = screen.getByRole("region", { name: "Comparing" });
      expect(scrolled.mock.contexts).toEqual([section]);
      expect(document.activeElement).toBe(section);

      fireEvent.click(screen.getByRole("button", { name: "Back to log" }));
      expect(document.activeElement).toBe(screen.getByText("Compare 40"));
      expect(scrolled.mock.contexts.at(-1)).toBe(
        document.querySelector('[data-compare-end="to"]')
      );

      // A second comparison from the log counts as started too.
      screen.getByText("Compare 31").focus();
      rerender(<History compareKey="20:31" />);
      expect(document.activeElement).toBe(section);
    } finally {
      scrolled.mockRestore();
    }
  });

  it.each(["ruler", "picker"])(
    "leaves the reader on the %s when the comparison changes from there",
    (from) => {
      const { rerender } = render(<History compareKey="31:40" />);
      const control = screen.getByText(from);
      control.focus();
      rerender(<History compareKey="20:40" />);
      expect(document.activeElement).toBe(control);
    }
  );
});
