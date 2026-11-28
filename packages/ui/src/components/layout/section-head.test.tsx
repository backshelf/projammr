import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { SectionHead } from "./section-head";

afterEach(cleanup);

describe("SectionHead", () => {
  it("separates title and count in the accessible name and respects heading levels", () => {
    render(
      <>
        <SectionHead count={2}>COMMENTS</SectionHead>
        <SectionHead as="h3">BATTERY</SectionHead>
        <SectionHead as="h4">SCOPE</SectionHead>
      </>
    );

    expect(
      screen.getByRole("heading", { name: /^COMMENTS\s*,\s*2$/, level: 2 })
    ).toBeInstanceOf(HTMLHeadingElement);
    expect(
      screen.getByRole("heading", { name: "BATTERY", level: 3 })
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "SCOPE", level: 4 })
    ).toBeTruthy();
  });
});
