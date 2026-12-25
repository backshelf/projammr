import type {
  BlockNoteEditor,
  BlockSchema,
  InlineContentSchema,
  StyleSchema,
} from "@blocknote/core";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

let mobile = true;
let coarsePointer = false;
let focusedEditor: AnyEditor | null = null;
let editorFocused = true;
let activeStyles: Record<string, boolean> = {};
let cursorBlock = {
  id: "b1",
  type: "paragraph",
  content: [] as Array<{ type: string; text?: string }>,
};
let canUndo = true;
let canRedo = false;

mock.module("@workspace/ui/hooks/use-mobile", () => ({
  useIsMobile: () => mobile,
}));
mock.module("@workspace/ui/hooks/use-coarse-pointer", () => ({
  useCoarsePointer: () => coarsePointer,
}));
import * as blocknoteReact from "@blocknote/react";

type AnyEditor = BlockNoteEditor<BlockSchema, InlineContentSchema, StyleSchema>;

mock.module("@blocknote/react", () => ({
  ...blocknoteReact,
  useEditorFocus: (_opts: unknown, editor: AnyEditor) =>
    focusedEditor !== null ? focusedEditor === editor : editorFocused,
  useEditorState: ({
    selector,
    editor,
  }: {
    selector: (ctx: { editor: AnyEditor }) => unknown;
    editor: AnyEditor;
  }) => selector({ editor }),
}));

const { EditorAccessoryBar } = await import("./accessory-bar");

function makeViewport(height = 844) {
  const listeners = new Map<string, Set<() => void>>();
  const vp = {
    height,
    offsetTop: 0,
    scale: 1,
    addEventListener: (type: string, listener: () => void) => {
      const set = listeners.get(type) ?? new Set<() => void>();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener: (type: string, listener: () => void) => {
      listeners.get(type)?.delete(listener);
    },
  };
  const emit = (type: string) => {
    for (const listener of listeners.get(type) ?? []) {
      listener();
    }
  };
  return { vp, emit };
}

function makeEditor() {
  const openSuggestionMenu = mock();
  const editor = {
    schema: {
      blockSpecs: {
        paragraph: {},
        checkListItem: {},
        section: {},
      },
    },
    getActiveStyles: () => activeStyles,
    getTextCursorPosition: () => ({ block: cursorBlock }),
    getExtension: (ext: unknown) => {
      if (ext === "history") {
        return {
          undoCommand: () => canUndo,
          redoCommand: () => canRedo,
        };
      }
      return { openSuggestionMenu };
    },
    canExec: (cmd: () => boolean) => cmd(),
    updateBlock: mock(),
    insertBlocks: mock(() => [{ id: "b2" }]),
    setTextCursorPosition: mock(),
    toggleStyles: mock(),
    undo: mock(),
    redo: mock(),
    focus: mock(),
  } as unknown as AnyEditor & {
    updateBlock: ReturnType<typeof mock>;
    insertBlocks: ReturnType<typeof mock>;
    setTextCursorPosition: ReturnType<typeof mock>;
    toggleStyles: ReturnType<typeof mock>;
    undo: ReturnType<typeof mock>;
    redo: ReturnType<typeof mock>;
    focus: ReturnType<typeof mock>;
  };
  return { editor, openSuggestionMenu };
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  unstubAllGlobals();
  mobile = true;
  coarsePointer = false;
  focusedEditor = null;
  editorFocused = true;
  activeStyles = {};
  cursorBlock = { id: "b1", type: "paragraph", content: [] };
  canUndo = true;
  canRedo = false;
});

describe("EditorAccessoryBar", () => {
  it("renders nothing on desktop fine-pointer or when read-only or unfocused", () => {
    const { editor } = makeEditor();

    mobile = false;
    coarsePointer = false;
    const { rerender } = render(
      <EditorAccessoryBar
        editor={editor}
        editable
        lyricsPrefixes={{ rhyme: "~", synonym: "@" }}
      />
    );
    expect(screen.queryByRole("toolbar")).toBeNull();

    mobile = true;
    rerender(
      <EditorAccessoryBar
        editor={editor}
        editable={false}
        lyricsPrefixes={{ rhyme: "~", synonym: "@" }}
      />
    );
    expect(screen.queryByRole("toolbar")).toBeNull();

    editorFocused = false;
    rerender(
      <EditorAccessoryBar
        editor={editor}
        editable
        lyricsPrefixes={{ rhyme: "~", synonym: "@" }}
      />
    );
    expect(screen.queryByRole("toolbar")).toBeNull();
  });

  it("renders on coarse-pointer tablets even when useIsMobile is false and uses phone/coarse visibility classes", () => {
    const { editor } = makeEditor();
    mobile = false;
    coarsePointer = true;

    render(
      <EditorAccessoryBar
        editor={editor}
        editable
        lyricsPrefixes={{ rhyme: "~", synonym: "@" }}
      />
    );

    const toolbar = screen.getByRole("toolbar", {
      name: "Lyrics and formatting",
    });
    expect(toolbar.className).toContain("hidden");
    expect(toolbar.className).toContain("phone:block");
    expect(toolbar.className).toContain("coarse:block");
    expect(toolbar.className).not.toContain("md:hidden");
  });

  it("renders all lyrics and formatting actions on mobile and triggers editor commands", () => {
    const { editor, openSuggestionMenu } = makeEditor();
    activeStyles = { bold: true };
    render(
      <EditorAccessoryBar
        editor={editor}
        editable
        lyricsPrefixes={{ rhyme: "~", synonym: "@" }}
      />
    );

    const toolbar = screen.getByRole("toolbar", {
      name: "Lyrics and formatting",
    });
    expect(toolbar.style.bottom).toBe("var(--dock, 0px)");

    fireEvent.click(screen.getByRole("button", { name: "Add section" }));
    expect(editor.updateBlock).toHaveBeenCalledWith(cursorBlock, {
      type: "section",
    });

    fireEvent.click(screen.getByRole("button", { name: "Rhymes" }));
    expect(editor.focus).toHaveBeenCalled();
    expect(openSuggestionMenu).toHaveBeenCalledWith("~", {
      deleteTriggerCharacter: true,
      ignoreQueryLength: true,
    });

    editor.focus.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Synonyms" }));
    expect(editor.focus).toHaveBeenCalled();
    expect(openSuggestionMenu).toHaveBeenCalledWith("@", {
      deleteTriggerCharacter: true,
      ignoreQueryLength: true,
    });

    fireEvent.click(screen.getByRole("button", { name: "Checklist" }));
    expect(editor.updateBlock).toHaveBeenCalledWith(cursorBlock, {
      type: "checkListItem",
    });

    const bold = screen.getByRole("button", { name: "Bold" });
    expect(bold.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(bold);
    expect(editor.toggleStyles).toHaveBeenCalledWith({ bold: true });

    const italic = screen.getByRole("button", { name: "Italic" });
    expect(italic.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(italic);
    expect(editor.toggleStyles).toHaveBeenCalledWith({ italic: true });

    const undo = screen.getByRole("button", {
      name: "Undo",
    }) as HTMLButtonElement;
    const redo = screen.getByRole("button", {
      name: "Redo",
    }) as HTMLButtonElement;
    expect(undo.disabled).toBe(false);
    expect(redo.disabled).toBe(true);
    fireEvent.click(undo);
    expect(editor.undo).toHaveBeenCalledTimes(1);
  });

  it("inserts a new section after a non-empty block", () => {
    const { editor } = makeEditor();
    cursorBlock = {
      id: "b1",
      type: "paragraph",
      content: [{ type: "text", text: "Existing lyric" }],
    };

    render(<EditorAccessoryBar editor={editor} editable />);
    fireEvent.click(screen.getByRole("button", { name: "Add section" }));

    expect(editor.insertBlocks).toHaveBeenCalledWith(
      [{ type: "section" }],
      cursorBlock,
      "after"
    );
    expect(editor.setTextCursorPosition).toHaveBeenCalledWith("b2", "start");
  });

  it("pins above iOS visualViewport keyboard and stays at 0px instead of var(--dock, 0px) during scroll", () => {
    const { editor } = makeEditor();
    const { vp, emit } = makeViewport(844);
    stubGlobal("innerWidth", 390);
    stubGlobal("innerHeight", 844);
    stubGlobal("visualViewport", vp);

    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    document.body.appendChild(editable);

    render(<EditorAccessoryBar editor={editor} editable />);
    const toolbar = screen.getByRole("toolbar");
    expect(toolbar.style.bottom).toBe("var(--dock, 0px)");

    act(() => {
      editable.focus();
      editable.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      vp.height = 544;
      vp.offsetTop = 0;
      emit("resize");
    });
    expect(toolbar.style.bottom).toBe("300px");

    // Visual viewport scrolls down so vv.height + vv.offsetTop === innerHeight
    act(() => {
      vp.offsetTop = 300;
      emit("scroll");
    });
    expect(toolbar.style.bottom).toBe("0px");

    // Keyboard dismisses -> returns to dock fallback
    act(() => {
      vp.height = 844;
      vp.offsetTop = 0;
      emit("resize");
    });
    expect(toolbar.style.bottom).toBe("var(--dock, 0px)");
  });

  it("stays at 0px on Android resizes-content when the layout viewport shrinks for the keyboard", () => {
    const { editor } = makeEditor();
    const { vp } = makeViewport(844);
    stubGlobal("innerWidth", 390);
    stubGlobal("innerHeight", 844);
    stubGlobal("visualViewport", vp);

    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    document.body.appendChild(editable);

    render(<EditorAccessoryBar editor={editor} editable />);
    const toolbar = screen.getByRole("toolbar");
    expect(toolbar.style.bottom).toBe("var(--dock, 0px)");

    act(() => {
      editable.focus();
      editable.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      stubGlobal("innerHeight", 520);
      vp.height = 520;
      window.dispatchEvent(new Event("resize"));
    });
    expect(toolbar.style.bottom).toBe("0px");

    act(() => {
      stubGlobal("innerHeight", 844);
      vp.height = 844;
      window.dispatchEvent(new Event("resize"));
    });
    expect(toolbar.style.bottom).toBe("var(--dock, 0px)");
  });

  it("stays hidden when soft keyboard is open for an unrelated input and never stacks bars across two mounted editors", () => {
    const first = makeEditor();
    const second = makeEditor();
    const { vp, emit } = makeViewport(844);
    stubGlobal("innerWidth", 390);
    stubGlobal("innerHeight", 844);
    stubGlobal("visualViewport", vp);
    editorFocused = false;

    const { rerender } = render(
      <>
        <EditorAccessoryBar editor={first.editor} editable />
        <EditorAccessoryBar editor={second.editor} editable />
      </>
    );
    act(() => {
      vp.height = 544;
      emit("resize");
    });
    expect(screen.queryAllByRole("toolbar")).toHaveLength(0);

    focusedEditor = second.editor;
    rerender(
      <>
        <EditorAccessoryBar editor={first.editor} editable />
        <EditorAccessoryBar editor={second.editor} editable />
      </>
    );
    expect(screen.getAllByRole("toolbar")).toHaveLength(1);
  });

  it("prevents default on pointerDown so touch taps keep editor focus", () => {
    const { editor } = makeEditor();
    render(
      <EditorAccessoryBar
        editor={editor}
        editable
        lyricsPrefixes={{ rhyme: "~", synonym: "@" }}
      />
    );

    const bold = screen.getByRole("button", { name: "Bold" });
    const rhymes = screen.getByRole("button", { name: "Rhymes" });
    expect(fireEvent.pointerDown(bold)).toBe(false);
    expect(fireEvent.pointerDown(rhymes)).toBe(false);
  });

  it("does not throw when Add section or Checklist is clicked without an active text cursor", () => {
    const { editor } = makeEditor();
    editor.getTextCursorPosition = mock(() => {
      throw new Error("no active text selection");
    }) as unknown as typeof editor.getTextCursorPosition;

    render(<EditorAccessoryBar editor={editor} editable />);

    expect(() =>
      fireEvent.click(screen.getByRole("button", { name: "Add section" }))
    ).not.toThrow();
    expect(() =>
      fireEvent.click(screen.getByRole("button", { name: "Checklist" }))
    ).not.toThrow();
    expect(editor.updateBlock).not.toHaveBeenCalled();
    expect(editor.insertBlocks).not.toHaveBeenCalled();
  });
});
