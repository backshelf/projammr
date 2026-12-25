import { act } from "@testing-library/react";
import { afterEach, expect, it, mock } from "bun:test";
import { createRoot, type Root } from "react-dom/client";
import GlobalError from "./global-error";

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

it("offers another try and a way home when nothing of the app is left", () => {
  const retry = mock();
  // It renders a document of its own, so it takes the place of this one's.
  const frame = document.implementation.createHTMLDocument();
  root = createRoot(frame);
  act(() => root!.render(<GlobalError retry={retry} />));

  const page = frame.documentElement;
  expect(page.textContent).toContain("This page couldn't load");
  expect(page.querySelector("a")?.getAttribute("href")).toBe("/projects");
  act(() => page.querySelector("button")!.click());
  expect(retry).toHaveBeenCalledTimes(1);
});
