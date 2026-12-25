"use client";

import { Kbd } from "@workspace/ui/components/kbd";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@workspace/ui/components/tooltip";
import type { LyricsPrefixes } from "./context";
import { openLookup } from "./open-lookup";
import type { LyricsEditor } from "./schema";

const TOOL =
  "inline-flex cursor-pointer items-baseline gap-1.5 rounded-sm text-micro text-ink-soft motion-ink hover:text-ink focus-visible:focus-ring";

/**
 * The line above a lyric: the two lookups, each with the key that opens it
 * while typing, and a heading for the gutter's columns that says what they
 * count. The lookups sit out under a finger, where the accessory bar above
 * the keyboard has them.
 */
export function LyricsToolbar({
  editor,
  editable,
  prefixes,
}: {
  editor: LyricsEditor;
  editable: boolean;
  prefixes: LyricsPrefixes | null;
}) {
  return (
    <div
      data-slot="lyrics-toolbar"
      className="mb-2 flex items-baseline gap-4 leading-normal"
    >
      {editable && (
        <div className="flex gap-4 phone:hidden coarse:hidden">
          {prefixes?.rhyme != null && (
            <LookupButton
              editor={editor}
              label="Rhymes"
              prefix={prefixes.rhyme}
            />
          )}
          {prefixes?.synonym != null && (
            <LookupButton
              editor={editor}
              label="Synonyms"
              prefix={prefixes.synonym}
            />
          )}
        </div>
      )}
      <Tooltip>
        <TooltipTrigger
          data-slot="lyrics-legend"
          className="ml-auto inline-flex cursor-help gap-1.5 rounded-sm text-micro text-ink-soft focus-visible:focus-ring coarse:min-h-11 coarse:items-center"
        >
          <span data-legend="syllables">syllables</span>
          <span data-legend="rhymes">rhyme</span>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="end">
          The number is how many syllables a line has. Lines with the same
          letter rhyme; a small letter is a near rhyme.
        </TooltipContent>
      </Tooltip>
    </div>
  );
}

function LookupButton({
  editor,
  label,
  prefix,
}: {
  editor: LyricsEditor;
  label: string;
  prefix: string;
}) {
  return (
    <button
      type="button"
      title={`${label} for a word: type ${prefix} and the word`}
      // The menu opens at the caret, so the press must not take it away.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => openLookup(editor, prefix)}
      className={TOOL}
    >
      {label}
      <Kbd variant="bare" aria-hidden>
        {prefix}
      </Kbd>
    </button>
  );
}
