import { PURGE_LOSS } from "@/entities/deletion-copy";
import { noteTitle } from "@/lib/utils";
import type { TrashedNote, TrashItem } from "@workspace/api/api";
import { pluralizeCount } from "@workspace/session-diff/format";
import type { DateInput, Formatters } from "@workspace/ui/lib/formatters";

const DAY_MS = 86_400_000;

/** One thing in a trash, as its row reads. */
export type TrashRow = {
  /** Names the thing to whoever restores or deletes it. */
  key: string;
  title: string;
  meta: string;
  /** What the confirm says deleting it for good takes with it. */
  loss: string;
};

/** "12 days left", counting a part of a day as one; "Goes today" on the last. */
export function timeLeft(
  expiresAt: DateInput,
  now: DateInput = Date.now()
): string {
  const left = new Date(expiresAt).getTime() - new Date(now).getTime();
  const days = Math.ceil(left / DAY_MS);
  return days <= 1 ? "Goes today" : `${pluralizeCount(days, "day")} left`;
}

export const projectTrashKey = ({
  kind,
  id,
}: Pick<TrashItem, "kind" | "id">): string => `${kind}:${id}`;

export const projectTrashRows = (
  items: readonly TrashItem[],
  format: Pick<Formatters, "relative">
): TrashRow[] =>
  items.map((item) => ({
    key: projectTrashKey(item),
    title: item.title,
    meta: [
      item.kind === "track" ? "Track" : "Collection",
      item.archived && "Archived",
      `Deleted ${format.relative(item.trashedAt)}${item.trashedBy ? ` by ${item.trashedBy.name}` : ""}`,
      timeLeft(item.expiresAt),
    ]
      .filter(Boolean)
      .join(" · "),
    loss: PURGE_LOSS[item.kind],
  }));

export const noteTrashRows = (
  notes: readonly TrashedNote[],
  format: Pick<Formatters, "relative">
): TrashRow[] =>
  notes.map((note) => ({
    key: String(note.id),
    title: noteTitle(note.title),
    meta: [
      note.wasLyrics && "Lyrics",
      `Deleted ${format.relative(note.trashedAt)}`,
      timeLeft(note.expiresAt),
      note.preview !== note.title && note.preview,
    ]
      .filter(Boolean)
      .join(" · "),
    loss: "Nobody can read it or bring it back afterwards. This cannot be undone.",
  }));
