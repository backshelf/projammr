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
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
  mock,
  spyOn,
} from "bun:test";
import { advanceTimersByTimeAsync } from "@workspace/test/timers";

const copyText = mock(async () => {});
const push = mock();
const linkDialogOpen = mock();
let latestEditorProps: BlockEditorProps | null = null;

let pathname = "/notes/7";
mock.module("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push, refresh: mock() }),
}));
mock.module("next/dynamic", () => ({
  default: () => (props: BlockEditorProps) => {
    latestEditorProps = props;
    return null;
  },
}));
const deleteNote = mock(async () => ({ ok: true }));
const unlinkNote = mock(async () => ({ ok: true }));
const linkNote = mock(async () => ({ ok: true }));
const restoreNote = mock(async () => ({ linkLost: false }));
mock.module("@/actions/notes", () => ({
  deleteNote,
  linkNote,
  restoreNote,
  unlinkNote,
}));
mock.module("@/components/copy-text/CopyTextProvider", () => ({
  useCopyText: () => copyText,
}));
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
let restoreVersion: ((versionId: number) => Promise<void>) | null = null;
mock.module("@/components/notebook/NoteVersionsDialog", () => ({
  NoteVersionsDialog: (props: {
    onRestore: (versionId: number) => Promise<void>;
  }) => {
    restoreVersion = props.onRestore;
    return null;
  },
}));
const restoreNoteVersionClient = mock();
const createNoteClient = mock();
const saveNoteClient = mock();
const getNoteClient = mock();
mock.module("@/lib/notes-client", () => ({
  createNoteClient,
  getNoteClient,
  getNoteVersionClient: mock(),
  listNoteVersionsClient: mock(),
  restoreNoteVersionClient,
  saveNoteClient,
}));
mock.module("@/lib/settings/provider", () => ({
  useSetting: () => "plain",
}));
let offline = false;
mock.module("next/offline", () => ({ useOffline: () => offline }));
let mobile = false;
mock.module("@workspace/ui/hooks/use-mobile", () => ({
  useIsMobile: () => mobile,
}));
mock.module("@/components/theme/AppThemeProvider", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}));
const toastSuccess = mock();
const toastError = mock();
const toastDismiss = mock();
mock.module("sonner", () => ({
  toast: { success: toastSuccess, error: toastError, dismiss: toastDismiss },
}));

const { NoteEditor } = await import("./NoteEditor");
type NoteSource = import("./NoteEditor").NoteSource;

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

const blocks = (text: string) => [
  {
    type: "paragraph" as const,
    content: [{ type: "text" as const, text, styles: {} }],
  },
];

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

const saved = (note: Partial<NoteDetail>) => ({
  data: { ...detail(), ...note },
  response: new Response(null, { status: 200 }),
});
const refused = (status: number) => ({
  error: { error: "nope" },
  response: new Response(null, { status }),
});

const savesWork = () => {
  saveNoteClient.mockReset();
  saveNoteClient.mockImplementation(async (id, version) =>
    saved({ id, version: version + 1 })
  );
};
beforeEach(savesWork);

afterEach(async () => {
  // Unsaved edits outlive their editor, so let every one of them save.
  jest.useRealTimers();
  savesWork();
  cleanup();
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
  pathname = "/notes/7";
  push.mockClear();
  linkNote.mockClear();
  restoreNote.mockClear();
  unlinkNote.mockClear();
  toastDismiss.mockClear();
  getNoteClient.mockReset();
  mobile = false;
  offline = false;
  notebookMock = null;
  latestEditorProps = null;
  copyText.mockClear();
  linkDialogOpen.mockClear();
  deleteNote.mockClear();
  toastSuccess.mockClear();
  toastError.mockClear();
  createNoteClient.mockReset();
});

describe("NoteEditor keys", () => {
  it("copies the text on screen on y and opens the link dialog on t on the notebook surface", () => {
    renderEditor("notebook");

    act(() =>
      latestEditorProps!.onDocumentDirty!(() => blocks("not saved yet"))
    );
    press("y");
    expect(copyText).toHaveBeenCalledWith("not saved yet", expect.anything());
    press("t");
    expect(linkDialogOpen).toHaveBeenLastCalledWith(true);
  });

  it("pushes no note keys on a track page", () => {
    renderEditor("track");

    press("y");
    press("t");
    expect(copyText).not.toHaveBeenCalled();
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
    expect(
      screen.getByRole("button", {
        name: "Use as a track’s lyrics…",
      })
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Export or print…" })
    ).toBeTruthy();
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
    expect(toastError).toHaveBeenLastCalledWith("Couldn’t pin note");
    fireEvent.click(screen.getByRole("button", { name: "Note actions" }));
    expect(screen.getByRole("button", { name: "Pin" })).toBeTruthy();
    savesWork();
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

describe("NoteEditor with unsaved text", () => {
  const layout: React.ComponentProps<typeof NoteEditor>["layout"] = ({
    status,
    menu,
    modeSwitch,
    editor,
  }) => (
    <div>
      {status}
      {modeSwitch}
      {menu}
      {editor}
    </div>
  );
  const show = (
    source: NoteSource,
    surface: "notebook" | "track" = "notebook"
  ) =>
    render(
      <CommandRegistry
        commands={NOTEBOOK_COMMANDS}
        context={{} as unknown as ActionContext}
      >
        <NoteEditor surface={surface} layout={layout} {...source} />
      </CommandRegistry>
    );
  const type = (text: string) =>
    act(() => latestEditorProps!.onDocumentDirty!(() => blocks(text)));
  const settle = () =>
    act(async () => {
      await advanceTimersByTimeAsync(1500);
    });
  const warnsBeforeUnload = () => {
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    return unload.defaultPrevented;
  };
  const theirs = {
    ...detail(),
    version: 4,
    body: blocks("theirs"),
  } as NoteDetail;

  /** Types "mine" onto a note somebody else has changed meanwhile. */
  const meetConflict = async () => {
    jest.useFakeTimers();
    saveNoteClient.mockResolvedValueOnce(refused(409));
    getNoteClient.mockResolvedValue(saved(theirs));
    const view = show({ note: detail() });
    type("mine");
    await settle();
    return view;
  };

  it("keeps the text editable on a conflict and saves it over the other version on Keep mine", async () => {
    await meetConflict();

    expect(screen.getByRole("alert").textContent).toContain("Two versions");
    expect(latestEditorProps?.editable).toBe(true);
    expect(warnsBeforeUnload()).toBe(true);

    type("mine, and more");
    saveNoteClient.mockResolvedValueOnce(
      saved({ version: 5, body: blocks("mine, and more") as never })
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    });

    expect(saveNoteClient).toHaveBeenLastCalledWith(7, 4, {
      body: blocks("mine, and more"),
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(warnsBeforeUnload()).toBe(false);
  });

  it("shows the other version when asked, and still offers the replaced text", async () => {
    await meetConflict();

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Use the other version" })
      );
    });

    expect(latestEditorProps?.value).toBe(JSON.stringify(blocks("theirs")));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(toastError).not.toHaveBeenCalled();
    toastSuccess.mock.lastCall![1].action.onClick();
    expect(copyText).toHaveBeenLastCalledWith("mine", expect.anything());
  });

  it("changes nothing when the other version cannot be loaded", async () => {
    await meetConflict();
    getNoteClient.mockRejectedValue(new TypeError("Failed to fetch"));

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Use the other version" })
      );
    });

    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy my text" }));
    expect(copyText).toHaveBeenLastCalledWith("mine", expect.anything());

    getNoteClient.mockResolvedValue(saved(theirs));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    });
  });

  it("holds the text after the note is left and gives it back when opened again", async () => {
    const view = await meetConflict();
    view.unmount();

    expect(warnsBeforeUnload()).toBe(true);
    const [, options] = toastError.mock.lastCall!;
    options.action.onClick();
    expect(push).toHaveBeenCalledWith("/notes/7");

    show({ note: theirs });
    expect(latestEditorProps?.value).toBe(JSON.stringify(blocks("mine")));
    expect(screen.getByRole("alert")).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    });
    expect(warnsBeforeUnload()).toBe(false);
  });

  it("saves what was just typed before restoring an earlier version", async () => {
    mobile = true;
    restoreNoteVersionClient.mockImplementation(async (id, _, version) =>
      saved({ id, version: version + 1, body: blocks("as it was") })
    );
    render(
      <CommandRegistry
        commands={NOTEBOOK_COMMANDS}
        context={{} as unknown as ActionContext}
      >
        <NoteEditor
          surface={"notebook"}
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
    act(() => latestEditorProps!.onDocumentDirty!(() => blocks("just typed")));
    fireEvent.click(screen.getByRole("button", { name: "Note actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Earlier versions" }));

    await act(() => restoreVersion!(3));

    expect(saveNoteClient).toHaveBeenCalledTimes(1);
    // The restore names the version that save made, not the one loaded.
    expect(restoreNoteVersionClient).toHaveBeenCalledWith(7, 3, 2);
    expect(latestEditorProps!.value).toContain("as it was");
  });

  it("saves by itself when the connection returns", async () => {
    jest.useFakeTimers();
    saveNoteClient.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    saveNoteClient.mockResolvedValueOnce(saved({ version: 2 }));
    show({ note: detail() });
    offline = true;
    type("written on a train");
    await settle();
    expect(
      screen.getByText("Offline. Will save when you’re back.")
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();

    offline = false;
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });

    expect(saveNoteClient).toHaveBeenLastCalledWith(7, 1, {
      body: blocks("written on a train"),
    });
    expect(screen.getByText("Saved")).toBeTruthy();
  });

  it("puts a left draft in the notebook when its track was given other lyrics", async () => {
    jest.useFakeTimers();
    pathname = "/project/1/track/3";
    createNoteClient.mockResolvedValueOnce(refused(409));
    createNoteClient.mockResolvedValueOnce(saved({ id: 9 }));
    const view = show({ draft: { trackId: 3 } }, "track");
    fireEvent.click(screen.getByRole("button", { name: "Write lyrics…" }));
    type("mine");
    view.unmount();
    await settle();

    expect(createNoteClient).toHaveBeenLastCalledWith(
      expect.objectContaining({ trackId: undefined, body: blocks("mine") })
    );
    toastSuccess.mock.lastCall![1].action.onClick();
    expect(push).toHaveBeenCalledWith("/notes/9");
    expect(warnsBeforeUnload()).toBe(false);
  });

  it("opens a new note ready to type, with its type to choose, and names the tab once saved", async () => {
    jest.useFakeTimers();
    pathname = "/notes/new";
    createNoteClient.mockResolvedValueOnce(
      saved({ id: 9, title: "Halogen", lyricsMode: true })
    );
    show({ draft: {} });
    expect(latestEditorProps?.autoFocus).toBe(true);
    expect(latestEditorProps?.variant).toBe("plain");

    await act(async () => {
      fireEvent.click(screen.getByText("Lyrics"));
    });
    expect(latestEditorProps?.variant).toBe("lyrics");
    expect(createNoteClient).not.toHaveBeenCalled();

    type("Halogen");
    await settle();
    expect(createNoteClient).toHaveBeenCalledWith(
      expect.objectContaining({ lyricsMode: true })
    );
    expect(document.title).toStartWith("Halogen");
  });

  it("offers Undo on deleting a note, and says when its track no longer takes it", async () => {
    mobile = true;
    show({ note: detail() });
    fireEvent.click(screen.getByRole("button", { name: "Note actions" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });
    expect(screen.getByText(/restore it for 30 days/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(
        screen.getAllByRole("button", { name: "Delete" }).at(-1)!
      );
    });
    expect(toastSuccess.mock.lastCall![0]).toBe("Deleted “Verse”");

    restoreNote.mockResolvedValueOnce({ linkLost: true });
    await act(async () => {
      toastSuccess.mock.lastCall![1].action.onClick();
    });
    expect(restoreNote).toHaveBeenCalledWith(7);
    expect(toastSuccess.mock.lastCall![0]).toBe(
      "Restored “Verse” to your notebook. It could not go back to its track"
    );
  });

  it("offers Undo on unlinking my own lyrics, and asks first about someone else's", async () => {
    mobile = true;
    const linked = {
      ...detail({ unlink: true }),
      author: { id: "u1", name: "Ana" },
      track: { id: 3, title: "Halogen", projectId: 1 },
    } as unknown as NoteDetail;
    const unlink = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Note actions" }));
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Unlink from track" })
        );
      });
    };
    const view = show({ note: linked });
    await unlink();
    expect(unlinkNote).toHaveBeenCalledTimes(1);
    await act(async () => {
      toastSuccess.mock.lastCall![1].action.onClick();
    });
    expect(linkNote).toHaveBeenCalledWith(7, 3);
    view.unmount();

    show(
      { note: { ...linked, can: { ...linked.can, delete: false } } },
      "track"
    );
    await unlink();
    expect(unlinkNote).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Unlink Ana’s lyrics?")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Unlink" }));
    });
    expect(unlinkNote).toHaveBeenCalledTimes(2);
  });
});
