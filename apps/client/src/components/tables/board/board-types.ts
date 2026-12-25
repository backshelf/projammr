import type { CellValue } from "@/components/tables/generic-table-types";
import type {
  RowActionsConfig,
  RowActionsTarget,
} from "@/components/tables/RowActions";
import type { PriorityLevel } from "@workspace/api/api";

/** What a board card renders — the projection of a row onto a kanban face. */
export type BoardCardData = {
  id: number;
  title: string;
  subtitle?: string;
  /** When the row's set was last saved. */
  savedAt?: string | null;
  image?: string | null;
  priority?: PriorityLevel;
  archived?: boolean;
};

/** One card's row menu: the same actions the list offers on that row. */
export type BoardCardMenu = {
  config: RowActionsConfig;
  target: RowActionsTarget;
  /** Saves a renamed title from the phone sheet. */
  onRenameSave?: (title: string) => Promise<boolean>;
};

/** What the board lets its host do to the cards it holds. */
export type BoardHandle = {
  openPeek: (rowId: number | null) => void;
  setRenaming: (renaming: boolean) => void;
  /** Saves one field of a card's row, showing it at once. */
  saveField: (
    rowId: number,
    field: string,
    value: CellValue
  ) => Promise<boolean>;
  /** Reads every column again, as far down as each has been loaded. */
  refresh: () => void;
};
