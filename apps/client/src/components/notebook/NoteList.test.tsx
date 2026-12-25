import { CommandRegistry } from "@/components/commands/provider";
import { NOTEBOOK_COMMANDS } from "@/components/commands/notebook";
import type { ActionContext } from "@/components/commands/types";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { NoteSummary } from "@workspace/api/api";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

const push = mock();
let pathname = "/notes";
let summaries: NoteSummary[] = [];
let noteLines = new Map<number, string>();

mock.module("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push }),
}));
mock.module("@/components/notebook/NotebookShell", () => ({
  useNotebook: () => ({ summaries }),
}));
mock.module("@/lib/notes-client", () => ({
  searchNoteLines: async () => noteLines,
}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ children, ...props }: React.ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));
mock.module("@workspace/ui/components/format-provider", () => ({
  useFormat: () => ({ relative: () => "just now" }),
}));

const { NoteList } = await import("./NoteList");

function note(id: number, overrides: Partial<NoteSummary> = {}): NoteSummary {
  return {
    id,
    title: `Note ${id}`,
    preview: "",
    pinned: false,
    updatedAt: "2026-01-01T00:00:00.000Z",
    track: null,
    ...overrides,
  } as NoteSummary;
}

function press(key: string) {
  window.dispatchEvent(new KeyboardEvent("keydown", { key }));
}

function renderList() {
  return render(
    <CommandRegistry
      commands={NOTEBOOK_COMMANDS}
      context={{} as unknown as ActionContext}
    >
      <NoteList />
    </CommandRegistry>
  );
}

// Visible order is pinned first: 1, 3, then 2 and 4.
const NOTES = [note(1, { pinned: true }), note(2), note(3, { pinned: true })];

beforeEach(() => {
  pathname = "/notes";
  noteLines = new Map();
  summaries = [...NOTES, note(4)];
});

afterEach(() => {
  cleanup();
  push.mockClear();
});

describe("NoteList filter", () => {
  it("finds a word past a note's opening lines and shows the line holding it", async () => {
    noteLines = new Map([[2, "under my umbrella tonight"]]);
    renderList();
    fireEvent.change(screen.getByLabelText("Filter notes"), {
      target: { value: "umbrella" },
    });
    // Not yet read, so not yet "nothing".
    expect(screen.queryByText("Nothing matches your search.")).toBeNull();

    expect((await screen.findByText("umbrella")).tagName).toBe("MARK");
    expect(screen.getByText("Note 2")).toBeTruthy();
    expect(screen.queryByText("Note 1")).toBeNull();
  });
});

describe("NoteList keys", () => {
  it("opens the first note on j and the last on k when none is open", () => {
    renderList();

    press("j");
    expect(push).toHaveBeenLastCalledWith("/notes/1");
    press("k");
    expect(push).toHaveBeenLastCalledWith("/notes/4");
  });

  it("steps to the neighbour in pinned-then-rest order", () => {
    pathname = "/notes/3";
    renderList();

    press("j");
    expect(push).toHaveBeenLastCalledWith("/notes/2");
    press("k");
    expect(push).toHaveBeenLastCalledWith("/notes/1");
  });

  it("clamps at the ends", () => {
    pathname = "/notes/4";
    const { unmount } = renderList();
    press("j");
    expect(push).not.toHaveBeenCalled();
    unmount();

    pathname = "/notes/1";
    renderList();
    press("k");
    expect(push).not.toHaveBeenCalled();
  });

  it("walks only the notes the filter leaves and ignores j/k when nothing matches", () => {
    pathname = "/notes/1";
    renderList();
    const filter = screen.getByPlaceholderText("Filter notes…");
    fireEvent.change(filter, { target: { value: "note 4" } });
    (document.activeElement as HTMLElement | null)?.blur();

    press("j");
    expect(push).toHaveBeenLastCalledWith("/notes/4");

    push.mockClear();
    fireEvent.change(filter, { target: { value: "zzz" } });
    (document.activeElement as HTMLElement | null)?.blur();
    press("j");
    press("k");
    expect(push).not.toHaveBeenCalled();
  });

  it("focuses the filter on f and ignores navigation keys while typing in it", () => {
    renderList();
    const filter = screen.getByPlaceholderText("Filter notes…");
    expect(document.activeElement).not.toBe(filter);

    press("f");
    expect(document.activeElement).toBe(filter);

    fireEvent.keyDown(filter, { key: "j" });
    expect(push).not.toHaveBeenCalled();
  });

  it("exposes a programmatic label on the filter input", () => {
    renderList();
    expect(screen.getByRole("textbox", { name: "Filter notes" })).toBeTruthy();
  });

  it("keeps a persistent polite live region mounted and announces empty search results", async () => {
    renderList();

    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toBe("");

    const filter = screen.getByPlaceholderText("Filter notes…");
    fireEvent.change(filter, { target: { value: "zzz" } });

    expect(screen.getByRole("status")).toBe(status);
    await screen.findByText("Nothing matches your search.");
    expect(status.textContent).toBe("Nothing matches your search.");
  });
});
