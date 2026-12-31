import { CommandRegistry } from "@/components/commands/provider";
import { NOTEBOOK_COMMANDS } from "@/components/commands/notebook";
import type { ActionContext } from "@/components/commands/types";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { NoteDetail } from "@workspace/api/api";
import type { BlockEditorProps } from "@workspace/ui/components/block-editor";
import {
  LyricsContext,
  type LyricsDictionary,
} from "@workspace/ui/components/block-editor/lyrics/context";
import {
  AddLine,
  SectionFold,
} from "@workspace/ui/components/layout/empty-section";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { use, useEffect } from "react";

let mountedEditorCount = 0;
let latestEditorProps: BlockEditorProps | null = null;

mock.module("next/navigation", () => ({
  usePathname: () => "/project/5/track/10",
  useRouter: () => ({ push: mock(), refresh: mock() }),
  useSearchParams: () => new URLSearchParams(""),
}));

mock.module("next/dynamic", () => ({
  default: () =>
    function StubBlockEditor(props: BlockEditorProps) {
      mountedEditorCount++;
      latestEditorProps = props;
      const lyrics = use(LyricsContext);
      useEffect(() => {
        if (props.variant === "lyrics") {
          void lyrics?.dictionary.analyze(["midnight", "echo"]);
        }
      }, [lyrics?.dictionary, props.variant]);
      return (
        <div
          data-testid="stub-block-editor"
          data-variant={props.variant}
          contentEditable
          suppressContentEditableWarning
          tabIndex={0}
        />
      );
    },
}));

mock.module("@/actions/notes", () => ({
  deleteNote: mock(async () => ({ ok: true })),
  linkNote: mock(async () => ({ ok: true })),
  restoreNote: mock(async () => ({ ok: true })),
  unlinkNote: mock(async () => ({ ok: true })),
}));
mock.module("@/components/copy-text/CopyTextProvider", () => ({
  useCopyText: () => mock(async () => {}),
}));
mock.module("@/components/notebook/LinkNoteDialog", () => ({
  LinkNoteDialog: () => null,
}));
mock.module("@/components/notebook/NotebookShell", () => ({
  useNotebook: () => null,
}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ children, ...props }: React.ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));
mock.module("@/components/track/LinkNoteAction", () => ({
  LinkNoteAction: () => <button type="button">Link note</button>,
}));
mock.module("@/lib/notes-client", () => ({
  createNoteClient: mock(),
  getNoteClient: mock(),
  getNoteVersionClient: mock(),
  listNoteVersionsClient: mock(),
  restoreNoteVersionClient: mock(),
  saveNoteClient: mock(),
}));
mock.module("@/lib/settings/provider", () => ({
  useSetting: () => "lyrics",
}));
mock.module("@workspace/ui/hooks/use-mobile", () => ({
  useIsMobile: () => false,
}));
mock.module("@/components/theme/AppThemeProvider", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}));
mock.module("sonner", () => ({
  toast: { success: mock(), error: mock(), dismiss: mock() },
}));

let mayEditRole = true;
mock.module("@/hooks/use-project-role", () => ({
  useProjectRole: () => ({
    role: mayEditRole ? "editor" : "viewer",
    can: () => mayEditRole,
  }),
}));

const { TrackLyricsEditor } = await import("./TrackLyricsEditor");

function makeLyricsNote(can: Partial<NoteDetail["can"]> = {}): NoteDetail {
  return {
    id: 11,
    version: 1,
    title: "Verse 1",
    pinned: false,
    lyricsMode: true,
    body: [
      {
        type: "section",
        content: [{ type: "text", text: "Verse 1", styles: {} }],
      },
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Under streetlights\nAll alone", styles: {} },
        ],
      },
    ],
    can: { write: true, unlink: true, delete: true, ...can },
  } as unknown as NoteDetail;
}

function makeDictionary() {
  const analyze = mock(async () => []);
  const dictionary: LyricsDictionary = {
    analyze,
    rhymes: mock(async () => ({ perfect: [], near: [] })),
    synonyms: mock(async () => []),
  };
  return { analyze, dictionary };
}

afterEach(() => {
  cleanup();
  mountedEditorCount = 0;
  latestEditorProps = null;
  mayEditRole = true;
});

describe("TrackLyricsEditor", () => {
  it("renders static lyrics at rest without mounting BlockNoteEditor or calling dictionary.analyze", async () => {
    const { analyze, dictionary } = makeDictionary();

    render(
      <CommandRegistry
        commands={NOTEBOOK_COMMANDS}
        context={{} as unknown as ActionContext}
      >
        <LyricsContext
          value={{ dictionary, prefixes: { rhyme: null, synonym: null } }}
        >
          <SectionFold>
            <TrackLyricsEditor
              trackId={10}
              note={makeLyricsNote()}
              author={null}
            />
          </SectionFold>
        </LyricsContext>
      </CommandRegistry>
    );

    await Promise.resolve();
    expect(screen.getByText("Verse 1")).toBeTruthy();
    expect(screen.getByText("Under streetlights")).toBeTruthy();
    expect(screen.getByText("All alone")).toBeTruthy();
    expect(screen.queryByTestId("stub-block-editor")).toBeNull();
    expect(mountedEditorCount).toBe(0);
    expect(analyze).not.toHaveBeenCalled();
  });

  it("mounts BlockNoteEditor and activates DeferredLyricsGate on click-to-edit", async () => {
    const { analyze, dictionary } = makeDictionary();

    render(
      <CommandRegistry
        commands={NOTEBOOK_COMMANDS}
        context={{} as unknown as ActionContext}
      >
        <LyricsContext
          value={{ dictionary, prefixes: { rhyme: null, synonym: null } }}
        >
          <SectionFold>
            <TrackLyricsEditor
              trackId={10}
              note={makeLyricsNote()}
              author={null}
            />
          </SectionFold>
        </LyricsContext>
      </CommandRegistry>
    );

    fireEvent.click(screen.getByText("Under streetlights"));

    expect(screen.getByTestId("stub-block-editor")).toBeTruthy();
    expect(latestEditorProps?.variant).toBe("lyrics");
    await waitFor(() => {
      expect(analyze).toHaveBeenCalledWith(["midnight", "echo"]);
    });
  });

  it("never mounts BlockNoteEditor or analyzes lyrics for read-only viewers", async () => {
    mayEditRole = false;
    const { analyze, dictionary } = makeDictionary();

    render(
      <CommandRegistry
        commands={NOTEBOOK_COMMANDS}
        context={{} as unknown as ActionContext}
      >
        <LyricsContext
          value={{ dictionary, prefixes: { rhyme: null, synonym: null } }}
        >
          <SectionFold>
            <TrackLyricsEditor
              trackId={10}
              note={makeLyricsNote({ write: false, delete: false })}
              author="Ada"
            />
          </SectionFold>
        </LyricsContext>
      </CommandRegistry>
    );

    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    fireEvent.click(screen.getByText("Under streetlights"));
    await Promise.resolve();
    expect(screen.queryByTestId("stub-block-editor")).toBeNull();
    expect(mountedEditorCount).toBe(0);
    expect(analyze).not.toHaveBeenCalled();
  });

  it("unmounts collapsed static lyrics at rest and keeps mounted editor after edit mode starts", async () => {
    const { dictionary } = makeDictionary();

    render(
      <MotionProvider>
        <CommandRegistry
          commands={NOTEBOOK_COMMANDS}
          context={{} as unknown as ActionContext}
        >
          <LyricsContext
            value={{ dictionary, prefixes: { rhyme: null, synonym: null } }}
          >
            <SectionFold>
              <TrackLyricsEditor
                trackId={10}
                note={makeLyricsNote()}
                author={null}
              />
            </SectionFold>
          </LyricsContext>
        </CommandRegistry>
      </MotionProvider>
    );

    const toggle = screen.getByRole("button", { name: "LYRICS" });

    // Collapsing while in static read mode unmounts content (keepMounted=false).
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(screen.queryByText("Under streetlights")).toBeNull();
    });

    // Expanding shows static content again, still without mounting BlockNoteEditor.
    fireEvent.click(toggle);
    expect(await screen.findByText("Under streetlights")).toBeTruthy();
    expect(mountedEditorCount).toBe(0);

    // Enter edit mode, then collapse: keepMounted=true preserves the mounted editor.
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByTestId("stub-block-editor")).toBeTruthy();
    expect(mountedEditorCount).toBe(1);

    fireEvent.click(toggle);
    await waitFor(() => {
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
    });
    expect(screen.getByTestId("stub-block-editor")).toBeTruthy();
    expect(mountedEditorCount).toBe(1);
  });

  it("immediately mounts BlockNoteEditor and moves focus into it when adding lyrics via + Lyrics", async () => {
    const { analyze, dictionary } = makeDictionary();

    render(
      <CommandRegistry
        commands={NOTEBOOK_COMMANDS}
        context={{} as unknown as ActionContext}
      >
        <LyricsContext
          value={{ dictionary, prefixes: { rhyme: null, synonym: null } }}
        >
          <SectionFold>
            <TrackLyricsEditor trackId={10} note={null} author={null} />
            <AddLine label="Add to this track" />
          </SectionFold>
        </LyricsContext>
      </CommandRegistry>
    );

    expect(mountedEditorCount).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: /Lyrics/ }));

    const editor = await screen.findByTestId("stub-block-editor");
    expect(mountedEditorCount).toBe(1);
    await waitFor(() => {
      expect(document.activeElement).toBe(editor);
    });
    await waitFor(() => {
      expect(analyze).toHaveBeenCalledWith(["midnight", "echo"]);
    });
  });
});
