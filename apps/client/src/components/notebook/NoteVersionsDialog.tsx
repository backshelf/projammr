"use client";

import "@workspace/ui/styles/doc-prose.css";
import { ReadOnlyBlocks } from "@/components/editing/ReadOnlyBlocks";
import { InlineLoadError } from "@/components/product-linking/InlineLoadError";
import { useDialogLoader } from "@/hooks/use-dialog-loader";
import {
  getNoteVersionClient,
  listNoteVersionsClient,
} from "@/lib/notes-client";
import type { NoteVersion, NoteVersionSummary } from "@workspace/api/api";
import { parseInitialValue } from "@workspace/ui/lib/block-document";
import { Button } from "@workspace/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog";
import { useFormat } from "@workspace/ui/components/format-provider";
import { useCallback, useState } from "react";

/**
 * The texts a note held before: a list by time and person, then a read-only
 * look at the one picked, with the way to put it back.
 */
export function NoteVersionsDialog({
  noteId,
  onClose,
  onRestore,
}: {
  noteId: number;
  onClose: () => void;
  /** Puts the version back into the note and says how that went itself. */
  onRestore: (versionId: number) => Promise<void>;
}) {
  const format = useFormat();
  const [picked, setPicked] = useState<NoteVersionSummary | null>(null);
  const [restoring, setRestoring] = useState(false);

  const restore = async (versionId: number) => {
    setRestoring(true);
    try {
      await onRestore(versionId);
    } finally {
      onClose();
    }
  };

  return (
    <Dialog
      open
      // Leaving mid-restore would let typing race the text coming back.
      onOpenChange={(open) => {
        if (!open && !restoring) onClose();
      }}
    >
      <DialogContent className={"flex max-h-[85dvh] flex-col bg-paper"}>
        <DialogHeader>
          <DialogTitle>Earlier versions</DialogTitle>
          <DialogDescription>
            {picked
              ? [format.dateTime(picked.writtenAt), picked.writtenBy?.name]
                  .filter(Boolean)
                  .join(", by ")
              : "What this text said before it was rewritten."}
          </DialogDescription>
        </DialogHeader>
        {picked ? (
          <>
            <VersionText key={picked.id} noteId={noteId} version={picked} />
            <div className={"flex flex-wrap gap-2 coarse:gap-4"}>
              <Button
                disabled={restoring}
                onClick={() => void restore(picked.id)}
              >
                Restore this version
              </Button>
              <Button
                variant={"outline"}
                disabled={restoring}
                onClick={() => setPicked(null)}
              >
                Back to the list
              </Button>
            </div>
          </>
        ) : (
          <VersionList noteId={noteId} onPick={setPicked} />
        )}
      </DialogContent>
    </Dialog>
  );
}

const quiet = "text-small text-pretty text-ink-soft";

function VersionList({
  noteId,
  onPick,
}: {
  noteId: number;
  onPick: (version: NoteVersionSummary) => void;
}) {
  const format = useFormat();
  const load = useCallback(async () => {
    const { data } = await listNoteVersionsClient(noteId);
    return data ?? { error: "Couldn’t load earlier versions." };
  }, [noteId]);
  const { status, data, error, retry } =
    useDialogLoader<NoteVersionSummary[]>(load);

  if (status === "error") {
    return <InlineLoadError message={error!} onRetry={retry} />;
  }
  if (!data) return <p className={quiet}>Loading…</p>;
  if (data.length === 0) {
    return (
      <p className={quiet}>
        No earlier versions yet. When this text is rewritten, what it said
        before is kept here.
      </p>
    );
  }
  return (
    <ul className={"min-h-0 overflow-y-auto border-t border-rule"}>
      {data.map((version) => (
        <li key={version.id} className={"border-b border-rule"}>
          <button
            type={"button"}
            onClick={() => onPick(version)}
            className={
              "flex min-h-11 w-full cursor-pointer flex-col gap-0.5 px-1 py-2 text-left hover:bg-paper-sunk focus-visible:ring-2 focus-visible:ring-art focus-visible:outline-hidden"
            }
          >
            <span className={"text-small text-ink"}>
              {format.dateTime(version.writtenAt)}
              {version.writtenBy && (
                <span className={"text-ink-soft"}>
                  {" "}
                  · {version.writtenBy.name}
                </span>
              )}
            </span>
            <span className={"w-full truncate text-micro text-ink-soft"}>
              {version.title}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function VersionText({
  noteId,
  version,
}: {
  noteId: number;
  version: NoteVersionSummary;
}) {
  const load = useCallback(async () => {
    const { data } = await getNoteVersionClient(noteId, version.id);
    return data ?? { error: "Couldn’t load that version." };
  }, [noteId, version.id]);
  const { status, data, error, retry } = useDialogLoader<NoteVersion>(load);

  if (status === "error") {
    return <InlineLoadError message={error!} onRetry={retry} />;
  }
  if (!data) return <p className={quiet}>Loading…</p>;
  return (
    <div
      className={"doc min-h-0 overflow-y-auto border-y border-rule py-2"}
      data-variant={data.lyricsMode ? "lyrics" : "plain"}
    >
      <ReadOnlyBlocks
        blocks={parseInitialValue(data.body)}
        lyricsMode={data.lyricsMode}
      />
    </div>
  );
}
