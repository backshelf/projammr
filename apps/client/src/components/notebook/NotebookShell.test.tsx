import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import * as nextNavigation from "next/navigation";

let pathname = "/notes";

mock.module("next/navigation", () => ({
  ...nextNavigation,
  usePathname: () => pathname,
}));

const { NotebookShell } = await import("./NotebookShell");

afterEach(() => {
  cleanup();
  pathname = "/notes";
});

describe("NotebookShell", () => {
  it("shows topStrip on /notes and hides it on /notes/[id] so phone note view uses one drill-down header", () => {
    const { rerender } = render(
      <NotebookShell
        summaries={[]}
        topStrip={<div data-testid="top-strip">TopStrip</div>}
        list={<div>List</div>}
      >
        <div>Editor</div>
      </NotebookShell>
    );

    expect(
      screen.getByTestId("top-strip").parentElement?.className
    ).not.toContain(" hidden");

    pathname = "/notes/42";
    rerender(
      <NotebookShell
        summaries={[]}
        topStrip={<div data-testid="top-strip">TopStrip</div>}
        list={<div>List</div>}
      >
        <div>Editor</div>
      </NotebookShell>
    );

    expect(screen.getByTestId("top-strip").parentElement?.className).toContain(
      "hidden"
    );
  });

  it("reserves reactive --accessory-bar scroll clearance on the note pane without hardcoded 3.5rem", () => {
    pathname = "/notes/42";
    render(
      <NotebookShell summaries={[]} list={<div>List</div>}>
        <div data-testid="note-editor">Editor</div>
      </NotebookShell>
    );

    const notePane = screen.getByTestId("note-editor").parentElement!;
    expect(notePane.className).toContain(
      "scroll-pb-[calc(var(--dock,0px)+var(--keyboard,0px)+var(--accessory-bar,0px))]"
    );
    expect(notePane.className).not.toContain("+3.5rem");
  });
});
