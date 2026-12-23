import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { PageHead } from "./page-head";

afterEach(cleanup);

describe("PageHead", () => {
  it("bounds the action slot with max-w-full and min-w-0 so wrapped actions never overflow narrow viewports", () => {
    render(
      <PageHead
        title="Tracks"
        action={<button type="button">New track</button>}
      />
    );

    const actionSlot = screen.getByRole("button", {
      name: "New track",
    }).parentElement as HTMLElement;
    const classes = actionSlot.className.split(/\s+/);
    expect(classes).toContain("max-w-full");
    expect(classes).toContain("min-w-0");
  });
});
