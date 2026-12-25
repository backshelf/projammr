import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { CollectionProgress } from "./CollectionProgress";

afterEach(cleanup);

describe("CollectionProgress", () => {
  it("puts the bar's own figure beside it, and the finished tracks apart", () => {
    render(
      <CollectionProgress value={57.6} trackCount={6} completeCount={0} />
    );

    expect(screen.getByText("58%")).toBeTruthy();
    expect(screen.getByText("0 of 6 tracks finished")).toBeTruthy();
  });
});
