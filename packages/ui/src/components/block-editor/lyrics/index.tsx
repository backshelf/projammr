"use client";

import "../../../styles/block-editor-lyrics.css";
import { useCreateBlockNote, useEditorChange } from "@blocknote/react";
import { useCoarsePointer } from "@workspace/ui/hooks/use-coarse-pointer";
import { use, useMemo } from "react";
import { EditorFrame } from "../frame";
import { sectionInputRule } from "../section-block";
import { useBlockDocument } from "../use-document";
import { editorDomAttributes, type VariantProps } from "../variants";
import { lyricsAnalysis } from "./analysis";
import { LyricsContext } from "./context";
import { splitSoftBreaks } from "./normalise";
import { lyricsSchema } from "./schema";
import { LyricsSuggestionMenus } from "./suggestions";
import { LyricsToolbar } from "./toolbar";

/**
 * Lyrics: one line per block, with the syllable gutter and rhyme colouring
 * from the analysis plugin and the dictionary menus behind the prefix keys.
 *
 * The dictionary is read once, when the editor is created — an editor's
 * schema and extensions are fixed for its lifetime, so a provider that swaps
 * dictionaries would have to remount the editor for the change to land.
 */
export default function LyricsEditor({
  value,
  onChange,
  onDocumentDirty,
  editable,
  autoFocus,
  placeholder,
  ariaLabel,
  theme,
}: VariantProps) {
  const lyrics = use(LyricsContext);
  const dictionary = lyrics?.dictionary ?? null;
  const { initialContent, onDocumentChange } = useBlockDocument({
    value,
    onChange,
    onDocumentDirty,
    normalise: splitSoftBreaks,
  });

  const prefixes = lyrics?.prefixes ?? null;
  // The lookups open from a key, so an empty lyric says which. A finger has
  // the accessory bar's buttons instead.
  const coarsePointer = useCoarsePointer();
  const invite = [
    placeholder,
    !coarsePointer && prefixes?.rhyme
      ? `${prefixes.rhyme}word finds rhymes.`
      : null,
    !coarsePointer && prefixes?.synonym
      ? `${prefixes.synonym}word finds synonyms.`
      : null,
  ]
    .filter(Boolean)
    .join(" ");

  const extensions = useMemo(
    () => [sectionInputRule, lyricsAnalysis(dictionary)],
    [dictionary]
  );

  const editor = useCreateBlockNote({
    schema: lyricsSchema,
    initialContent,
    autofocus: autoFocus ? "end" : undefined,
    domAttributes: editorDomAttributes(ariaLabel),
    extensions,
    // One string under both keys: BlockNote prints `default` on whichever
    // empty line has the caret and `emptyDocument` on a lone empty block, and
    // the stylesheet keeps only the second, so the two must read alike for the
    // line that is both.
    placeholders: placeholder
      ? { default: invite, emptyDocument: invite }
      : undefined,
  });

  useEditorChange(onDocumentChange, editor);

  return (
    <>
      {lyrics && (
        <LyricsToolbar
          editor={editor}
          editable={editable ?? true}
          prefixes={prefixes}
        />
      )}
      <EditorFrame
        editor={editor}
        editable={editable}
        theme={theme}
        slashMenu={false}
        lyricsPrefixes={prefixes}
      >
        <LyricsSuggestionMenus editor={editor} />
      </EditorFrame>
    </>
  );
}
