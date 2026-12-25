"use client";

import { projectTrashKey, type TrashRow } from "@/components/trash/trash-row";
import { TrashList } from "@/components/trash/TrashList";
import {
  purgeTrash,
  restoreOutcome,
  restoreTrash,
  type TrashRef,
} from "@/entities/trash";
import { useMutate } from "@/hooks/use-mutate";
import { isActionError } from "@workspace/api/lib/action-result";
import { pluralizeCount } from "@workspace/session-diff/format";

/** The tracks and collections deleted from a project that can still come back. */
export function ProjectTrash({
  projectId,
  items,
  rows,
}: {
  projectId: number;
  items: readonly TrashRef[];
  rows: readonly TrashRow[];
}) {
  const mutate = useMutate();
  const refsOf = (acted: readonly TrashRow[]) => {
    const keys = new Set(acted.map(({ key }) => key));
    return items.filter((item) => keys.has(projectTrashKey(item)));
  };

  return (
    <TrashList
      label="DELETED"
      rows={rows}
      restore={async (acted) => {
        const refs = refsOf(acted);
        return restoreOutcome(
          refs,
          acted.length === 1 ? acted[0]!.title : undefined,
          await mutate(restoreTrash(projectId, refs))
        );
      }}
      purge={async (acted) => {
        const result = await mutate(purgeTrash(projectId, refsOf(acted)));
        if (isActionError(result)) return { ok: false, message: result.error };
        const what =
          acted.length === 1
            ? acted[0]!.title
            : pluralizeCount(result.purged, "item");
        return { ok: true, message: `Deleted ${what} for good` };
      }}
    />
  );
}
