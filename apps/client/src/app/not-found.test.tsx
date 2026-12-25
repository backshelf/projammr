import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "bun:test";
import NotFound, { metadata } from "./not-found";

afterEach(cleanup);

it("offers a way back from an address no route matches", () => {
  render(<NotFound />);
  expect(screen.getByRole("heading", { name: "Not found" })).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "Back to projects" }).getAttribute("href")
  ).toBe("/projects");
  expect(metadata.title).toBe("Not found");
});
