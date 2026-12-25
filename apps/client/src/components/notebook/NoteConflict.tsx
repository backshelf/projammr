"use client";

import { Button } from "@workspace/ui/components/button";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { useState, type Ref } from "react";

/**
 * Shown above the text while two versions of it exist: the one on screen,
 * which the server refused, and the one somebody else saved. Nothing is
 * thrown away until one of the choices is made, and typing goes on meanwhile.
 */
export function NoteConflict({
  ref,
  taken,
  onKeepMine,
  onUseOther,
  onCopy,
}: {
  ref?: Ref<HTMLDivElement>;
  /** The conflict is a draft's: its track was given other lyrics meanwhile. */
  taken: boolean;
  onKeepMine: () => Promise<void>;
  onUseOther: () => Promise<void>;
  onCopy: () => void;
}) {
  const [busy, setBusy] = useState(false);

  const choose = async (choice: () => Promise<void>) => {
    setBusy(true);
    try {
      await choice();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      ref={ref}
      role={"alert"}
      data-slot={"note-conflict"}
      className={
        "my-3 flex flex-col gap-3 border border-l-2 border-rule border-l-warn bg-paper-sunk px-4 py-3.5"
      }
    >
      <div className={"flex flex-col gap-1"}>
        <span className={cn(LABEL, "text-ink")}>
          {taken ? "Track already has lyrics" : "Two versions"}
        </span>
        <p className={"text-small text-pretty text-ink-soft"}>
          {taken
            ? "Someone added lyrics to this track while you were writing. Your text is still here, but it isn’t saved."
            : "This note was changed somewhere else while you were writing. Your text is still here, but it isn’t saved."}
        </p>
      </div>
      <div className={"flex flex-wrap items-center gap-2 coarse:gap-4"}>
        <Button
          size={"sm"}
          disabled={busy}
          onClick={() => void choose(onKeepMine)}
        >
          {taken ? "Save mine to my notebook" : "Keep mine"}
        </Button>
        <Button
          variant={"outline"}
          size={"sm"}
          disabled={busy}
          onClick={() => void choose(onUseOther)}
        >
          {taken ? "Use the other lyrics" : "Use the other version"}
        </Button>
        <Button variant={"ghost"} size={"sm"} onClick={onCopy}>
          Copy my text
        </Button>
      </div>
    </div>
  );
}
