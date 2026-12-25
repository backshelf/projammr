import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { Highlight, Searched } from "./Highlight";

afterEach(cleanup);

function marks(query: string | undefined, text: string) {
  const { container } = render(
    <Searched query={query}>
      <Highlight>{text}</Highlight>
    </Searched>
  );
  expect(container.textContent).toBe(text);
  return Array.from(container.querySelectorAll("mark"), (m) => m.textContent);
}

describe("Highlight", () => {
  it("marks each searched word wherever it appears, ignoring case", () => {
    expect(marks("tide low", "Low Tide (low mix)")).toEqual([
      "Low",
      "Tide",
      "low",
    ]);
  });

  it("reads a query as text, not as a pattern", () => {
    expect(marks("(v2.", "Halogen (v2.1)")).toEqual(["(v2."]);
    expect(marks(".*", "Halogen")).toEqual([]);
  });

  it("leaves the text alone when nothing is searched", () => {
    expect(marks(undefined, "Halogen")).toEqual([]);
  });
});
