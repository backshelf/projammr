import { CommandRegistry } from "@/components/commands/provider";
import { NOTEBOOK_COMMANDS } from "@/components/commands/notebook";
import type { ActionContext } from "@/components/commands/types";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { NoteDetail } from "@workspace/api/api";
import type { BlockEditorProps } from "@workspace/ui/components/block-editor";
import { afterEach, describe, expect, it, jest, mock, spyOn } from "bun:test";
import { advanceTimersByTimeAsync } from "@workspace/test/timers";

const copyNoteText = mock(async () => {});
const linkDialogOpen = mock();
let latestEditorProps: BlockEditorProps | null = null;

mock.module("next/navigation", () => ({
  usePathname: () => "/notes/7",
  useRouter: () => ({ push: mock(), refresh: mock() }),
}));
mock.module("next/dynamic", () => ({
  default: () => (props: BlockEditorProps) => {
    latestEditorProps = props;
    return null;
  },
}));
const deleteNote = mock(async () => ({ ok: true }));
const unlinkNote = mock(async () => ({ ok: true }));
mock.module("@/actions/notes", () => ({
  deleteNote,
  unlinkNote,
}));
mock.module("@/components/notebook/copy-note-text", () => ({ copyNoteText }));
mock.module("@/components/notebook/LinkNoteDialog", () => ({
  LinkNoteDialog: ({ open }: { open: boolean }) => {
    linkDialogOpen(open);
    return null;
  },
}));
let notebookMock: {
  upsert: ReturnType<typeof mock>;
  remove: ReturnType<typeof mock>;
} | null = null;
mock.module("@/components/notebook/NotebookShell", () => ({
  useNotebook: () => notebookMock,
}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ children, ...props }: React.ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));
const createNoteClient = mock();
const saveNoteClient = mock();
mock.module("@/lib/notes-client", () => ({
  createNoteClient,
  saveNoteClient,
}));
mock.module("@/lib/settings/provider", () => ({
  useSetting: () => "plain",
}));
let mobile = false;
mock.module("@workspace/ui/hooks/use-mobile", () => ({
  useIsMobile: () => mobile,
}));
mock.module("@/components/theme/AppThemeProvider", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}));
const toastSuccess = mock();
const toastError = mock();
mock.module("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

const { NoteEditor } = await import("./NoteEditor");

function detail(can: Partial<NoteDetail["can"]> = {}): NoteDetail {
  return {
    id: 7,
    version: 1,
    title: "Verse",
    pinned: false,
    lyricsMode: false,
    body: [{ type: "paragraph" }],
    can: { write: true, unlink: false, delete: true, ...can },
  } as unknown as NoteDetail;
}

function press(key: string) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key }));
  });
}

function renderEditor(surface: "notebook" | "track", note = detail()) {
  return render(
    <CommandRegistry
      commands={NOTEBOOK_COMMANDS}
      context={{} as unknown as ActionContext}
    >
      <NoteEditor
        surface={surface}
        note={note}
        layout={({ editor }) => <div>{editor}</div>}
      />
    </CommandRegistry>
  );
}

afterEach(() => {
  cleanup();
  jest.useRealTimers();
  mobile = false;
  notebookMock = null;
  latestEditorProps = null;
  copyNoteText.mockClear();
  linkDialogOpen.mockClear();
  deleteNote.mockClear();
  toastSuccess.mockClear();
  toastError.mockClear();
  createNoteClient.mockReset();
  saveNoteClient.mockReset();
});

describe("NoteEditor keys", () => {
  it("copies the note's text on y and opens the link dialog on t on the notebook surface", () => {
    renderEditor("notebook");

    press("y");
    expect(copyNoteText).toHaveBeenCalledWith(7);
    press("t");
    expect(linkDialogOpen).toHaveBeenLastCalledWith(true);
  });

  it("pushes no note keys on a track page", () => {
    renderEditor("track");

    press("y");
    press("t");
    expect(copyNoteText).not.toHaveBeenCalled();
    expect(linkDialogOpen).not.toHaveBeenCalledWith(true);
  });

  it("leaves t unavailable when the note is not owned or already linked to a track", () => {
    const { unmount } = renderEditor("notebook", detail({ delete: false }));
    press("t");
    expect(linkDialogOpen).not.toHaveBeenCalledWith(true);
    unmount();

    renderEditor("notebook", detail({ unlink: true }));
    press("t");
    expect(linkDialogOpen).not.toHaveBeenCalledWith(true);
  });

  it("opens a bottom sheet of touch-sized note actions on mobile", () => {
    mobile = true;
    render(
      <CommandRegistry
        commands={NOTEBOOK_COMMANDS}
        context={{} as unknown as ActionContext}
      >
        <NoteEditor
          surface="notebook"
          note={detail()}
          layout={({ menu, editor }) => (
            <div>
              {menu}
              {editor}
            </div>
          )}
        />
      </CommandRegistry>
    );

    fireEvent.click(screen.getByRole("button", { name: "Note actions" }));
    expect(screen.queryByRole("menuitemcheckbox")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Lyrics mode", pressed: false })
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pin" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Link to track" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("exposes aria-pressed=true on the mobile Lyrics mode button when lyrics mode is active", () => {
    mobile = true;
    render(
      <CommandRegistry
        commands={NOTEBOOK_COMMANDS}
        context={{} as unknown as ActionContext}
      >
        <NoteEditor
          surface="notebook"
          note={{ ...detail(), lyricsMode: true }}
          layout={({ menu, editor }) => (
            <div>
              {menu}
              {editor}
            </div>
          )}
        />
      </CommandRegistry>
    );

    fireEvent.click(screen.getByRole("button", { name: "Note actions" }));
    expect(
      screen.getByRole("button", { name: "Lyrics mode", pressed: true })
    ).toBeTruthy();
  });

  it("shows a Retry button on save error, guards beforeunload, and skips unmount save after delete", async () => {
    saveNoteClient.mockResolvedValueOnce({
      error: { error: "down" },
      response: new Response(null, { status: 500 }),
    });
    saveNoteClient.mockResolvedValueOnce({
      data: detail(),
      response: new Response(null, { status: 200 }),
    });

    mobile = true;
    const view = render(
      <CommandRegistry
        commands={NOTEBOOK_COMMANDS}
        context={{} as unknown as ActionContext}
      >
        <NoteEditor
          surface="notebook"
          note={detail()}
          layout={({ status, menu, editor }) => (
            <div>
              {status}
              {menu}
              {editor}
            </div>
          )}
        />
      </CommandRegistry>
    );

    fireEvent.click(screen.getByRole("button", { name: "Note actions" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Pin" }));
    });

    // Error state renders an explicit Retry button and blocks beforeunload.
    const retry = await screen.findByRole("button", { name: "Retry" });
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);

    // Clicking Retry re-submits and succeeds, clearing the beforeunload guard.
    await act(async () => {
      fireEvent.click(retry);
    });
    expect(saveNoteClient).toHaveBeenCalledTimes(2);
    const unloadAfterSave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unloadAfterSave);
    expect(unloadAfterSave.defaultPrevented).toBe(false);

    // Queue another failing save, then delete the note and unmount — no stale PATCH.
    saveNoteClient.mockResolvedValueOnce({
      error: { error: "down" },
      response: new Response(null, { status: 500 }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Note actions" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Pin" }));
    });
    expect(saveNoteClient).toHaveBeenCalledTimes(3);

    fireEvent.click(screen.getByRole("button", { name: "Note actions" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });
    const confirmDelete = screen
      .getAllByRole("button", { name: "Delete" })
      .at(-1)!;
    await act(async () => {
      fireEvent.click(confirmDelete);
    });
    expect(deleteNote).toHaveBeenCalledWith(7);

    view.unmount();
    expect(saveNoteClient).toHaveBeenCalledTimes(3);
  });

  it("avoids JSON.stringify and JSON.parse on keystrokes and flushes blocks on debounce, setMode, and unmount", async () => {
    jest.useFakeTimers();
    saveNoteClient.mockImplementation(async (_id, version, patch) => ({
      data: { ...detail(), version: version + 1, ...patch },
      response: new Response(null, { status: 200 }),
    }));

    mobile = true;
    const view = render(
      <CommandRegistry
        commands={NOTEBOOK_COMMANDS}
        context={{} as unknown as ActionContext}
      >
        <NoteEditor
          surface="notebook"
          note={detail()}
          layout={({ menu, editor }) => (
            <div>
              {menu}
              {editor}
            </div>
          )}
        />
      </CommandRegistry>
    );

    expect(latestEditorProps?.onDocumentDirty).toBeDefined();
    expect(latestEditorProps?.onChange).toBeUndefined();

    const stringifySpy = spyOn(JSON, "stringify");
    const parseSpy = spyOn(JSON, "parse");

    try {
      type Blocks = ReturnType<
        Parameters<NonNullable<BlockEditorProps["onDocumentDirty"]>>[0]
      >;
      let currentBlocks: Blocks = [
        {
          type: "paragraph",
          content: [{ type: "text", text: "first", styles: {} }],
        },
      ];
      const readBlocks = mock<() => Blocks>(() => currentBlocks);

      // Simulate rapid typing: zero JSON.stringify, zero JSON.parse, zero eager block reads.
      act(() => {
        latestEditorProps!.onDocumentDirty!(readBlocks);
        currentBlocks = [
          {
            type: "paragraph",
            content: [{ type: "text", text: "second", styles: {} }],
          },
        ];
        latestEditorProps!.onDocumentDirty!(readBlocks);
      });

      expect(stringifySpy).not.toHaveBeenCalled();
      expect(parseSpy).not.toHaveBeenCalled();
      expect(readBlocks).not.toHaveBeenCalled();

      // Debounce fires at 1,500 ms and flushes the latest blocks once.
      await act(async () => {
        await advanceTimersByTimeAsync(1500);
      });
      expect(readBlocks).toHaveBeenCalledTimes(1);
      expect(saveNoteClient).toHaveBeenCalledTimes(1);
      expect(saveNoteClient).toHaveBeenLastCalledWith(7, 1, {
        body: currentBlocks,
      });

      // Typing again and toggling Lyrics mode flushes and serializes once for remount.
      currentBlocks = [
        {
          type: "paragraph",
          content: [{ type: "text", text: "verse line", styles: {} }],
        },
      ];
      act(() => {
        latestEditorProps!.onDocumentDirty!(readBlocks);
      });
      expect(stringifySpy).not.toHaveBeenCalled();
      expect(parseSpy).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: "Note actions" }));
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Lyrics mode" }));
      });
      expect(saveNoteClient).toHaveBeenCalledTimes(2);
      expect(saveNoteClient).toHaveBeenLastCalledWith(7, 2, {
        body: currentBlocks,
        lyricsMode: true,
      });
      expect(parseSpy).not.toHaveBeenCalled();
      expect(latestEditorProps?.variant).toBe("lyrics");
      expect(latestEditorProps?.value).toBe(JSON.stringify(currentBlocks));

      // Pending edit flushes on unmount without losing the latest typed characters.
      const finalBlocks: Blocks = [
        {
          type: "paragraph",
          content: [{ type: "text", text: "final edit", styles: {} }],
        },
      ];
      act(() => {
        latestEditorProps!.onDocumentDirty!(() => finalBlocks);
      });
      view.unmount();
      expect(saveNoteClient).toHaveBeenCalledTimes(3);
      expect(saveNoteClient).toHaveBeenLastCalledWith(7, 3, {
        body: finalBlocks,
      });
    } finally {
      stringifySpy.mockRestore();
      parseSpy.mockRestore();
    }
  });

  it("updates menu label and NotebookShell optimistically on pin and reverts on 500 error or 409 conflict", async () => {
    let resolveSave!: (value: {
      data?: NoteDetail;
      error?: unknown;
      response: Response;
    }) => void;
    saveNoteClient.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        })
    );

    const upsert = mock();
    notebookMock = { upsert, remove: mock() };
    mobile = true;

    render(
      <CommandRegistry
        commands={NOTEBOOK_COMMANDS}
        context={{} as unknown as ActionContext}
      >
        <NoteEditor
          surface="notebook"
          note={detail()}
          layout={({ status, menu, editor }) => (
            <div>
              {status}
              {menu}
              {editor}
            </div>
          )}
        />
      </CommandRegistry>
    );

    fireEvent.click(screen.getByRole("button", { name: "Note actions" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Pin" }));
    });

    // Before saveNoteClient settles, NotebookShell upsert and menu text already flip.
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert.mock.calls[0]![0]).toMatchObject({ id: 7, pinned: true });
    fireEvent.click(screen.getByRole("button", { name: "Note actions" }));
    expect(screen.getByRole("button", { name: "Unpin" })).toBeTruthy();

    // Server responds with HTTP 500 -> rolls back menu label, NotebookShell, and toasts.
    await act(async () => {
      resolveSave({
        error: { error: "down" },
        response: new Response(null, { status: 500 }),
      });
    });

    expect(upsert).toHaveBeenCalledTimes(2);
    expect(upsert.mock.calls[1]![0]).toMatchObject({ id: 7, pinned: false });
    expect(toastError).toHaveBeenCalledWith("Couldn’t pin note");
    expect(screen.getByRole("button", { name: "Pin" })).toBeTruthy();

    // Try pinning again and hit HTTP 409 conflict -> rolls back again.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Pin" }));
    });
    expect(upsert).toHaveBeenCalledTimes(3);
    expect(upsert.mock.calls[2]![0]).toMatchObject({ id: 7, pinned: true });

    await act(async () => {
      resolveSave({
        error: { error: "conflict" },
        response: new Response(null, { status: 409 }),
      });
    });

    expect(upsert).toHaveBeenCalledTimes(4);
    expect(upsert.mock.calls[3]![0]).toMatchObject({ id: 7, pinned: false });
    expect(toastError).toHaveBeenCalledWith("This note changed elsewhere");
    fireEvent.click(screen.getByRole("button", { name: "Note actions" }));
    expect(screen.getByRole("button", { name: "Pin" })).toBeTruthy();
  });
});

describe("NoteEditor read-first mode", () => {
  const lyricsNote = (
    overrides: Partial<NoteDetail> = {},
    can: Partial<NoteDetail["can"]> = {}
  ): NoteDetail => ({
    ...detail(can),
    lyricsMode: true,
    body: [
      {
        type: "section",
        content: [{ type: "text", text: "Chorus", styles: {} }],
      },
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Hold the night\nWait for dawn", styles: {} },
        ],
      },
      {
        type: "paragraph",
        content: [
          {
            type: "link",
            href: "https://example.com",
            content: [{ type: "text", text: "Demo link", styles: {} }],
          },
        ],
      },
    ],
    ...overrides,
  });

  it("renders static ReadOnlyBlocks at rest on the track surface without mounting BlockNoteEditor", () => {
    const { container } = render(
      <CommandRegistry
        commands={NOTEBOOK_COMMANDS}
        context={{} as unknown as ActionContext}
      >
        <NoteEditor
          surface="track"
          note={lyricsNote()}
          layout={({ editAction, editing, editor }) => (
            <div data-editing={String(editing)}>
              {editAction}
              {editor}
            </div>
          )}
        />
      </CommandRegistry>
    );

    expect(latestEditorProps).toBeNull();
    expect(container.querySelector('[data-editing="false"]')).toBeTruthy();
    expect(
      container.querySelector('[data-content-type="section"]')?.textContent
    ).toBe("Chorus");
    expect(screen.getByText("Hold the night")).toBeTruthy();
    expect(screen.getByText("Wait for dawn")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
  });

  it("never mounts BlockNoteEditor for read-only viewers even when clicking the text", () => {
    render(
      <CommandRegistry
        commands={NOTEBOOK_COMMANDS}
        context={{} as unknown as ActionContext}
      >
        <NoteEditor
          surface="track"
          note={lyricsNote({}, { write: false, delete: false })}
          layout={({ editAction, editor }) => (
            <div>
              {editAction}
              {editor}
            </div>
          )}
        />
      </CommandRegistry>
    );

    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    fireEvent.click(screen.getByText("Hold the night"));
    expect(latestEditorProps).toBeNull();
  });

  it("ignores link clicks and enters edit mode on lyrics click or Edit button without spurious saves", () => {
    const { unmount } = render(
      <CommandRegistry
        commands={NOTEBOOK_COMMANDS}
        context={{} as unknown as ActionContext}
      >
        <NoteEditor
          surface="track"
          note={lyricsNote()}
          layout={({ editAction, editor }) => (
            <div>
              {editAction}
              {editor}
            </div>
          )}
        />
      </CommandRegistry>
    );

    // Clicking a link inside static lyrics does not hydrate the editor.
    fireEvent.click(screen.getByRole("link", { name: "Demo link" }));
    expect(latestEditorProps).toBeNull();

    // Clicking the lyrics text hydrates BlockNoteEditor with the note's variant.
    fireEvent.click(screen.getByText("Hold the night"));
    expect(latestEditorProps).not.toBeNull();
    expect(latestEditorProps?.variant).toBe("lyrics");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(saveNoteClient).not.toHaveBeenCalled();

    unmount();
    latestEditorProps = null;

    // Clicking the explicit Edit button also hydrates BlockNoteEditor.
    render(
      <CommandRegistry
        commands={NOTEBOOK_COMMANDS}
        context={{} as unknown as ActionContext}
      >
        <NoteEditor
          surface="track"
          note={lyricsNote({ lyricsMode: false })}
          layout={({ editAction, editor }) => (
            <div>
              {editAction}
              {editor}
            </div>
          )}
        />
      </CommandRegistry>
    );

    const readLatestEditorProps = () => latestEditorProps;
    expect(readLatestEditorProps()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(readLatestEditorProps()?.variant).toBe("plain");
    expect(saveNoteClient).not.toHaveBeenCalled();
  });

  it("toggles Lyrics mode from the note menu while in static read mode and re-renders accurately", async () => {
    mobile = true;
    saveNoteClient.mockImplementation(async (_id, version, patch) => ({
      data: { ...detail(), version: version + 1, ...patch },
      response: new Response(null, { status: 200 }),
    }));

    const { container } = render(
      <CommandRegistry
        commands={NOTEBOOK_COMMANDS}
        context={{} as unknown as ActionContext}
      >
        <NoteEditor
          surface="track"
          note={lyricsNote({ lyricsMode: false })}
          layout={({ editAction, menu, editor }) => (
            <div>
              {editAction}
              {menu}
              {editor}
            </div>
          )}
        />
      </CommandRegistry>
    );

    expect(latestEditorProps).toBeNull();
    expect(container.querySelector('[data-variant="plain"]')).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Note actions" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Lyrics mode" }));
    });

    expect(saveNoteClient).toHaveBeenCalledTimes(1);
    expect(saveNoteClient).toHaveBeenLastCalledWith(
      7,
      1,
      expect.objectContaining({ lyricsMode: true })
    );
    // Remains in static read mode with updated variant and split soft breaks.
    expect(latestEditorProps).toBeNull();
    expect(container.querySelector('[data-variant="lyrics"]')).toBeTruthy();
    expect(screen.getByText("Hold the night")).toBeTruthy();
    expect(screen.getByText("Wait for dawn")).toBeTruthy();

    // Entering edit mode afterwards mounts BlockNoteEditor with the new variant.
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(latestEditorProps?.variant).toBe("lyrics");
  });

  it("keeps surface='notebook' in eager edit mode when writable", () => {
    renderEditor("notebook", lyricsNote());
    expect(latestEditorProps).not.toBeNull();
    expect(latestEditorProps?.variant).toBe("lyrics");
  });
});
