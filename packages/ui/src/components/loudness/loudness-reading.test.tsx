import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { stubGlobal } from "@workspace/test/globals";

import { LoudnessUnit } from "./loudness-unit";

afterEach(cleanup);

function stubCoarseMatchMedia(matches: boolean) {
  stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(pointer: coarse)" ? matches : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

describe("LoudnessUnit accessibility", () => {
  it("uses a native button trigger on coarse pointers without Base UI errors or aria-expanded on abbr", () => {
    stubCoarseMatchMedia(true);
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});
    try {
      const { container } = render(<LoudnessUnit unit="LUFS" />);
      const button = screen.getByRole("button", { name: "LUFS" });
      expect(button.tagName).toBe("BUTTON");
      expect(button.getAttribute("type")).toBe("button");
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(
        container.querySelector("abbr")?.getAttribute("aria-expanded")
      ).toBeNull();
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("keeps compact units out of tab order across pointer types", () => {
    expect(
      renderToStaticMarkup(<LoudnessUnit unit="M" compact />)
    ).not.toContain("tabindex");

    stubCoarseMatchMedia(true);
    render(<LoudnessUnit unit="TP" compact />);
    expect(
      screen.getByRole("button", { name: "TP" }).getAttribute("tabindex")
    ).toBe("-1");
  });
});
