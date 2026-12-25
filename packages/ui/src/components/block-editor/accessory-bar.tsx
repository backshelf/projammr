"use client";

import type {
  Block,
  BlockNoteEditor,
  BlockSchema,
  InlineContentSchema,
  PartialBlock,
  StyleSchema,
  Styles,
} from "@blocknote/core";
import type { Command } from "prosemirror-state";
import { SuggestionMenu } from "@blocknote/core/extensions";
import { useEditorFocus, useEditorState } from "@blocknote/react";
import {
  Undo as UndoIcon,
  Redo as RedoIcon,
  Bold as BoldIcon,
  Italic as ItalicIcon,
  ListCheck,
  Plus,
} from "@backshelf/icons";
import { useCoarsePointer } from "@workspace/ui/hooks/use-coarse-pointer";
import { useKeyboardBottomOffset } from "@workspace/ui/hooks/use-keyboard-inset";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { cn } from "@workspace/ui/lib/utils";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { LyricsPrefixes } from "./lyrics/context";

function isBlockEmpty<
  B extends BlockSchema,
  I extends InlineContentSchema,
  S extends StyleSchema,
>(block: Block<B, I, S>): boolean {
  if (!Array.isArray(block.content)) return false;
  return (
    block.content.length === 0 ||
    block.content.every(
      (item) =>
        item.type === "text" &&
        "text" in item &&
        typeof item.text === "string" &&
        item.text.length === 0
    )
  );
}

/** Keep caret and soft keyboard inside `.ProseMirror` when tapping bar tools. */
const keepEditorFocus = (
  event:
    React.MouseEvent<HTMLButtonElement> | React.PointerEvent<HTMLButtonElement>
) => {
  event.preventDefault();
};

const BAR_BUTTON = cn(
  "inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-md px-2 text-ink-soft motion-press",
  "hover:bg-[color-mix(in_oklab,var(--ink)_4%,transparent)] hover:text-ink",
  "focus-visible:ring-2 focus-visible:ring-art focus-visible:outline-hidden",
  "aria-pressed:bg-art/15 aria-pressed:text-art",
  "disabled:pointer-events-none disabled:opacity-35"
);

/**
 * Touch keyboard accessory bar for block/lyrics editors on phones and
 * coarse-pointer tablets: `+ Section`, `Rhymes`, `Synonyms`, `Checklist`,
 * `B/I`, and `Undo/Redo`, pinned directly above the soft keyboard on iOS
 * (`visualViewport` geometry) and Android (`resizes-content`), or above `Dock`
 * when no soft keyboard is open.
 */
export function EditorAccessoryBar<
  B extends BlockSchema,
  I extends InlineContentSchema,
  S extends StyleSchema,
>({
  editor,
  editable,
  lyricsPrefixes,
}: {
  editor: BlockNoteEditor<B, I, S>;
  editable: boolean;
  lyricsPrefixes?: LyricsPrefixes | null;
}) {
  const isMobile = useIsMobile();
  const isCoarsePointer = useCoarsePointer();
  const keyboardBottomOffset = useKeyboardBottomOffset();
  const editorFocused = useEditorFocus({ includeEditorUI: true }, editor);
  const [barFocused, setBarFocused] = useState(false);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const visible =
    (isMobile || isCoarsePointer) && editable && (editorFocused || barFocused);

  const syncScrollHint = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) {
      setCanScrollRight(false);
      return;
    }
    setCanScrollRight(el.scrollWidth - el.scrollLeft - el.clientWidth > 2);
  }, []);

  useEffect(() => {
    if (!visible) return;
    syncScrollHint();
    const el = scrollerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(syncScrollHint);
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible, syncScrollHint]);

  const readCursorBlock = (current: typeof editor) => {
    try {
      return current.getTextCursorPosition().block;
    } catch {
      return null;
    }
  };

  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      const styles = current.getActiveStyles();
      const isChecklist = readCursorBlock(current)?.type === "checkListItem";
      const history = current.getExtension("history") as
        { undoCommand?: Command; redoCommand?: Command } | undefined;
      return {
        bold: Boolean(styles.bold),
        italic: Boolean(styles.italic),
        isChecklist,
        canUndo: history?.undoCommand
          ? current.canExec(history.undoCommand)
          : true,
        canRedo: history?.redoCommand
          ? current.canExec(history.redoCommand)
          : true,
      };
    },
  });

  if (!visible) {
    return null;
  }
  if (typeof document === "undefined") return null;

  const hasSection = "section" in editor.schema.blockSpecs;
  const hasChecklist = "checkListItem" in editor.schema.blockSpecs;
  const rhymePrefix = lyricsPrefixes?.rhyme ?? null;
  const synonymPrefix = lyricsPrefixes?.synonym ?? null;

  const activeCursorBlock = () => {
    const existing = readCursorBlock(editor);
    if (existing) return existing;
    try {
      editor.focus();
      return editor.getTextCursorPosition().block;
    } catch {
      return null;
    }
  };

  const insertSection = () => {
    const block = activeCursorBlock();
    if (!block) return;
    if (block.type === "paragraph" && isBlockEmpty(block)) {
      editor.updateBlock(block, { type: "section" } as PartialBlock<B, I, S>);
      editor.setTextCursorPosition(block.id, "end");
    } else {
      const [inserted] = editor.insertBlocks(
        [{ type: "section" } as PartialBlock<B, I, S>],
        block,
        "after"
      );
      if (inserted) editor.setTextCursorPosition(inserted.id, "start");
    }
    editor.focus();
  };

  const toggleChecklist = () => {
    const block = activeCursorBlock();
    if (!block) return;
    editor.updateBlock(block, {
      type: block.type === "checkListItem" ? "paragraph" : "checkListItem",
    } as PartialBlock<B, I, S>);
    editor.focus();
  };

  const toggleStyle = (style: "bold" | "italic") => {
    editor.toggleStyles({ [style]: true } as Styles<S>);
    editor.focus();
  };

  const openLookup = (prefix: string) => {
    editor.focus();
    editor.getExtension(SuggestionMenu)?.openSuggestionMenu(prefix, {
      deleteTriggerCharacter: true,
      ignoreQueryLength: true,
    });
  };

  const undo = () => {
    editor.undo();
    editor.focus();
  };

  const redo = () => {
    editor.redo();
    editor.focus();
  };

  return createPortal(
    <div
      data-slot="editor-accessory-bar"
      role="toolbar"
      aria-label="Lyrics and formatting"
      onFocusCapture={() => setBarFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setBarFocused(false);
        }
      }}
      style={{
        bottom:
          keyboardBottomOffset !== null
            ? `${keyboardBottomOffset}px`
            : "var(--dock, 0px)",
      }}
      className="fixed inset-x-0 z-40 hidden border-t border-rule bg-paper/95 backdrop-blur-sm phone:block coarse:block"
    >
      <div
        ref={scrollerRef}
        onScroll={syncScrollHint}
        className="flex scrollbar-none items-center gap-0.5 overflow-x-auto px-2 py-0.5"
      >
        {hasSection && (
          <AccessoryTextButton
            label="Section"
            ariaLabel="Add section"
            icon={<Plus className="size-3.5" aria-hidden />}
            onClick={insertSection}
          />
        )}
        {rhymePrefix !== null && (
          <AccessoryTextButton
            label="Rhymes"
            onClick={() => openLookup(rhymePrefix)}
          />
        )}
        {synonymPrefix !== null && (
          <AccessoryTextButton
            label="Synonyms"
            onClick={() => openLookup(synonymPrefix)}
          />
        )}
        {hasChecklist && (
          <button
            type="button"
            aria-label="Checklist"
            aria-pressed={state.isChecklist}
            onMouseDown={keepEditorFocus}
            onPointerDown={keepEditorFocus}
            onClick={toggleChecklist}
            className={BAR_BUTTON}
          >
            <ListCheck className="size-4" aria-hidden />
          </button>
        )}
        <button
          type="button"
          aria-label="Bold"
          aria-pressed={state.bold}
          onMouseDown={keepEditorFocus}
          onPointerDown={keepEditorFocus}
          onClick={() => toggleStyle("bold")}
          className={BAR_BUTTON}
        >
          <BoldIcon className="size-4" aria-hidden />
        </button>
        <button
          type="button"
          aria-label="Italic"
          aria-pressed={state.italic}
          onMouseDown={keepEditorFocus}
          onPointerDown={keepEditorFocus}
          onClick={() => toggleStyle("italic")}
          className={BAR_BUTTON}
        >
          <ItalicIcon className="size-4" aria-hidden />
        </button>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label="Undo"
            disabled={!state.canUndo}
            onMouseDown={keepEditorFocus}
            onPointerDown={keepEditorFocus}
            onClick={undo}
            className={BAR_BUTTON}
          >
            <UndoIcon className="size-4" aria-hidden />
          </button>
          <button
            type="button"
            aria-label="Redo"
            disabled={!state.canRedo}
            onMouseDown={keepEditorFocus}
            onPointerDown={keepEditorFocus}
            onClick={redo}
            className={BAR_BUTTON}
          >
            <RedoIcon className="size-4" aria-hidden />
          </button>
        </div>
      </div>
      <span
        aria-hidden="true"
        data-slot="scroll-hint"
        data-visible={canScrollRight || undefined}
        className={cn(
          "pointer-events-none absolute inset-y-0 right-0 w-7 bg-linear-to-l from-paper via-paper/80 to-transparent motion-reveal",
          canScrollRight ? "opacity-100" : "opacity-0"
        )}
      />
    </div>,
    document.body
  );
}

function AccessoryTextButton({
  label,
  ariaLabel,
  icon,
  onClick,
}: {
  label: string;
  ariaLabel?: string;
  icon?: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onMouseDown={keepEditorFocus}
      onPointerDown={keepEditorFocus}
      onClick={onClick}
      className={cn(
        BAR_BUTTON,
        "px-2.5 font-sub text-micro tracking-[0.08em] uppercase"
      )}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
