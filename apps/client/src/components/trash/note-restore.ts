import type { TableActionResult } from "@/components/tables/generic-table-types";
import type { ActionError } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";

/** What restoring one note did, in one line. */
export const restoredNote = (
  title: string,
  result: { linkLost: boolean } | ActionError
): TableActionResult =>
  isActionError(result)
    ? { ok: false, message: result.error }
    : {
        ok: true,
        message: result.linkLost
          ? `Restored “${title}” to your notebook. It could not go back to its track`
          : `Restored “${title}”`,
      };
