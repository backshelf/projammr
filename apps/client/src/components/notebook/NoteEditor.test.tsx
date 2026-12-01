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
import { afterEach, describe, expect, it, mock } from "bun:test";

const copyNoteText = mock(async () => {});
const linkDialogOpen = mock();

mock.module("next/navigation", () => ({
  usePathname: () => "/notes/7",
  useRouter: () => ({ push: mock(), refresh: mock() }),
}));
mock.module("next/dynamic", () => ({
  default: () => () => null,
}));
mock.module("@/actions/notes", () => ({
  deleteNote: mock(),
  unlinkNote: mock(),
}));
mock.module("@/components/notebook/copy-note-text", () => ({ copyNoteText }));
mock.module("@/components/notebook/LinkNoteDialog", () => ({
  LinkNoteDialog: ({ open }: { open: boolean }) => {
    linkDialogOpen(open);
    return null;
  },
}));
mock.module("@/components/notebook/NotebookShell", () => ({
  useNotebook: () => null,
}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ children, ...props }: React.ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));
mock.module("@/lib/notes-client", () => ({
  createNoteClient: mock(),
  saveNoteClient: mock(),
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
mock.module("sonner", () => ({ toast: { success: mock(), error: mock() } }));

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
  mobile = false;
  copyNoteText.mockClear();
  linkDialogOpen.mockClear();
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
    expect(
      screen.getByRole("menuitemcheckbox", { name: "Lyrics mode" })
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pin" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Link to track" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });
});
