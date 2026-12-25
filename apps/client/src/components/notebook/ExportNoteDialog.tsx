"use client";

import "@workspace/ui/styles/doc-prose.css";
import { ReadOnlyBlocks } from "@/components/editing/ReadOnlyBlocks";
import type { NoteBlocks } from "@/components/notebook/note-work";
import { readBlockLines } from "@workspace/media/block-text";
import { Button } from "@workspace/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog";
import { Label } from "@workspace/ui/components/label";
import { Switch } from "@workspace/ui/components/switch";
import { useId, useState } from "react";
import { createPortal } from "react-dom";

/** A file name every desktop file system takes, from whatever the title holds. */
const fileName = (title: string) =>
  `${
    title
      .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80)
      .replace(/[. ]+$/, "") || "Note"
  }.txt`;

function download(name: string, text: string) {
  const url = URL.createObjectURL(
    new Blob([text], { type: "text/plain;charset=utf-8" })
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // The click has only started the download; the browser reads the URL after.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * Takes a note's text out of the app, as it stands on screen: a text file, or
 * the browser's print window, which also saves a PDF. The printed page is
 * portalled beside the app and shown only to the printer (`data-print-sheet`
 * in `doc-prose.css`).
 */
export function ExportNoteDialog({
  open,
  onOpenChange,
  title,
  blocks,
  lyricsMode,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  blocks: NoteBlocks;
  lyricsMode: boolean;
}) {
  const sectionsId = useId();
  const [withSections, setWithSections] = useState(true);
  const lines = readBlockLines(blocks);
  const kept = lines.filter((line) => withSections || !line.section);
  const printed = withSections
    ? blocks
    : blocks.filter((block) => !readBlockLines([block])[0]?.section);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={"bg-paper"}>
        <DialogHeader>
          <DialogTitle>Export</DialogTitle>
          <DialogDescription>
            Take the text as it is on screen, saved or not. To get a PDF, print
            it and pick “Save as PDF”.
          </DialogDescription>
        </DialogHeader>
        {lines.some((line) => line.section) && (
          <div className={"flex items-center justify-between gap-4"}>
            <Label htmlFor={sectionsId}>Include section names</Label>
            <Switch
              id={sectionsId}
              checked={withSections}
              onCheckedChange={setWithSections}
            />
          </div>
        )}
        <div className={"flex flex-wrap gap-2 coarse:gap-4"}>
          <Button
            onClick={() =>
              download(
                fileName(title),
                kept.map((line) => line.text).join("\n")
              )
            }
          >
            Download .txt
          </Button>
          <Button variant={"outline"} onClick={() => window.print()}>
            Print or save as PDF
          </Button>
        </div>
        {createPortal(
          <div
            data-print-sheet
            aria-hidden
            className={"doc hidden print:block"}
            data-variant={lyricsMode ? "lyrics" : "plain"}
          >
            <ReadOnlyBlocks blocks={printed} lyricsMode={lyricsMode} />
          </div>,
          document.body
        )}
      </DialogContent>
    </Dialog>
  );
}
