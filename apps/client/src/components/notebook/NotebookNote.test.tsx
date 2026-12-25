import type { NoteDetail } from "@workspace/api/api";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ReactNode } from "react";

mock.module("@/components/notebook/NoteEditor", () => ({
  NoteEditor: ({
    layout,
  }: {
    layout: (parts: {
      status: ReactNode;
      menu: ReactNode;
      editor: ReactNode;
    }) => ReactNode;
  }) =>
    layout({
      status: <span>Saved</span>,
      menu: <button type="button">Menu</button>,
      editor: <div data-testid="editor" />,
    }),
}));

const { NotebookNote } = await import("./NotebookNote");

afterEach(cleanup);

function makeNote(track: NoteDetail["track"] = null): NoteDetail {
  return {
    id: 3,
    title: "Chorus draft",
    preview: "Wait for the sun",
    pinned: false,
    lyricsMode: true,
    updatedAt: "2026-09-01T00:00:00.000Z",
    createdAt: "2026-09-01T00:00:00.000Z",
    track,
    body: [],
    version: 1,
    author: { id: "u1", name: "Ada", image: null },
    can: { write: true, unlink: true, delete: true },
  };
}

describe("NotebookNote", () => {
  it("links to the associated track from the sticky header when the note is linked", () => {
    render(
      <NotebookNote
        note={makeNote({
          id: 42,
          title: "Midnight Echoes",
          projectId: 7,
          projectName: "Album",
        })}
      />
    );

    const link = screen.getByRole("link", { name: "Midnight Echoes" });
    expect(link.getAttribute("href")).toBe("/project/7/track/42");
    expect(link.getAttribute("title")).toBe("Midnight Echoes");
  });

  it("omits the track link when the note is standalone", () => {
    render(<NotebookNote note={makeNote(null)} />);

    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Notes" })).toBeTruthy();
  });

  it("reserves reactive --accessory-bar clearance across phones and tablets without hardcoded 3.5rem", () => {
    const { container } = render(<NotebookNote note={makeNote(null)} />);
    const root = container.firstElementChild as HTMLElement;

    expect(root.className).toContain(
      "pb-[calc(var(--dock,0px)+var(--keyboard,0px)+var(--accessory-bar,0px))]"
    );
    expect(root.className).toContain(
      "md:pb-[calc(2.75rem+var(--dock,0px)+var(--keyboard,0px)+var(--accessory-bar,0px))]"
    );
    expect(root.className).not.toContain("+3.5rem");
  });
});
