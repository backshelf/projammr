import { fieldKind } from "@/fields";

import type { EntryMode } from "./cell-interaction";
import type { EditableCellConfig } from "./generic-table-types";

/** How a column's cells are entered, read off its editable-cell config. */
export function cellEntry(
  editableCells: Record<string, EditableCellConfig> | undefined,
  columnId: string
): EntryMode {
  const config = editableCells?.[columnId];
  return config ? fieldKind(config.type).entry : "none";
}
