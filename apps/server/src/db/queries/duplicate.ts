import { and, eq } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { fieldBagOf, setValues } from "./custom-fields.js";
import type { Tx } from "../index.js";
import { entityLabels } from "../schema/labels.js";

type Titled = PgTable & { projectId: PgColumn; title: PgColumn };

/**
 * What a copy of `title` is called: "Title (copy)", or the first free
 * "Title (copy 2)" and on when the project already has one. A copy of a copy
 * counts on from it rather than nesting.
 */
export async function copyTitle(
  tx: Tx,
  table: Titled,
  projectId: number,
  title: string
): Promise<string> {
  const base = title.replace(/ \(copy(?: \d+)?\)$/, "");
  const rows = await tx
    .select({ title: table.title })
    .from(table as PgTable)
    .where(eq(table.projectId, projectId));
  const taken = new Set(rows.map((row) => row.title));

  let candidate = `${base} (copy)`;
  for (let n = 2; taken.has(candidate); n++) candidate = `${base} (copy ${n})`;
  return candidate;
}

/** Gives the copy the original's labels and custom field values. */
export async function copyLabelsAndFields(
  tx: Tx,
  kind: "track" | "collection",
  projectId: number,
  fromId: number,
  toId: number
): Promise<void> {
  const labels = await tx
    .select({ labelId: entityLabels.labelId })
    .from(entityLabels)
    .where(
      and(eq(entityLabels.entityType, kind), eq(entityLabels.entityId, fromId))
    );
  if (labels.length > 0) {
    await tx.insert(entityLabels).values(
      labels.map(({ labelId }) => ({
        labelId,
        entityType: kind,
        entityId: toId,
      }))
    );
  }

  const fields = await fieldBagOf(kind, fromId, tx);
  await setValues(kind, projectId, [toId], fields, tx);
}
