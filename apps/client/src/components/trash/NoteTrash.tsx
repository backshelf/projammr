"use client";

import { purgeNote, restoreNote } from "@/actions/notes";
import type { TableActionResult } from "@/components/tables/generic-table-types";
import { restoredNote } from "@/components/trash/note-restore";
import type { TrashRow } from "@/components/trash/trash-row";
import { TrashList } from "@/components/trash/TrashList";
import type { ActionError } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { pluralizeCount } from "@workspace/session-diff/format";

/** Runs `act` on each note in turn; the first refusal ends it. */
async function each(
  rows: readonly TrashRow[],
  act: (id: number) => Promise<object | ActionError>,
  done: (count: number) => string
): Promise<TableActionResult> {
  let count = 0;
  for (const row of rows) {
    const result = await act(Number(row.key));
    if (isActionError(result)) {
      return {
        ok: false,
        message:
          count === 0 ? result.error : `${done(count)}, then: ${result.error}`,
      };
    }
    count += 1;
  }
  return { ok: true, message: done(count) };
}

/** The signed-in user's deleted notes that can still come back. */
export function NoteTrash({ rows }: { rows: readonly TrashRow[] }) {
  return (
    <TrashList
      label="DELETED NOTES"
      rows={rows}
      restore={async (acted) => {
        const [first] = acted;
        return first && acted.length === 1
          ? restoredNote(first.title, await restoreNote(Number(first.key)))
          : each(
              acted,
              restoreNote,
              (count) => `Restored ${pluralizeCount(count, "note")}`
            );
      }}
      purge={(acted) =>
        each(acted, purgeNote, (count) =>
          acted.length === 1
            ? `Deleted “${acted[0]!.title}” for good`
            : `Deleted ${pluralizeCount(count, "note")} for good`
        )
      }
    />
  );
}
