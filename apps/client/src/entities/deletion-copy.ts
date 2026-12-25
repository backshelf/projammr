import type { TableEntityKind, TrashItem } from "@workspace/api/api";

/** How long a deleted track, collection or note can be restored, as the server keeps it. */
export const TRASH_DAYS = 30;

/** The part of a delete confirm a kind decides. */
export type DeleteConfirmCopy = {
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
};

const intoTrash = (description: string): DeleteConfirmCopy => ({
  description,
  confirmLabel: "Move to trash",
  destructive: false,
});

/**
 * What the confirm says before `count` rows of a kind are deleted. A track or
 * a collection goes to the trash with everything it has; a session is deleted
 * for good.
 */
export const DELETE_CONFIRM: Record<
  TableEntityKind,
  (count: number) => DeleteConfirmCopy
> = {
  track: (count) =>
    intoTrash(
      count === 1
        ? `It goes to the project’s trash with its versions, comments and attachments, and can be restored for ${TRASH_DAYS} days. Its share links stop working while it is there. Sessions stay in the project.`
        : `They go to the project’s trash with their versions, comments and attachments, and can be restored for ${TRASH_DAYS} days. Their share links stop working while they are there. Sessions stay in the project.`
    ),
  collection: (count) =>
    intoTrash(
      count === 1
        ? `It goes to the project’s trash with its running order, comments and attachments, and can be restored for ${TRASH_DAYS} days. Its share links stop working while it is there. Its tracks stay in the project.`
        : `They go to the project’s trash with their running orders, comments and attachments, and can be restored for ${TRASH_DAYS} days. Their share links stop working while they are there. Their tracks stay in the project.`
    ),
  session: (count) => ({
    description:
      count === 1
        ? "Its save history, notes, comments and attachments are deleted. Its track stays, and so does the set on your computer. This cannot be undone."
        : "Their save history, notes, comments and attachments are deleted. Their tracks stay, and so do the sets on your computer. This cannot be undone.",
  }),
};

/** What deleting one thing in the trash for good takes with it and what it leaves. */
export const PURGE_LOSS: Record<TrashItem["kind"], string> = {
  track:
    "Its versions, comments, notes and share links are deleted. Its files stay in the project’s Files, its sessions stay in the project, and its lyrics stay in their writer’s notebook. This cannot be undone.",
  collection:
    "Its running order, comments, notes and share links are deleted. Its tracks stay in the project, and its files stay in the project’s Files. This cannot be undone.",
};
