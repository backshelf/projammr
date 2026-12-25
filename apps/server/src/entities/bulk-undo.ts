import { getColumns, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/index.js";
import { valuesFor } from "../db/queries/custom-fields.js";
import {
  getEntityLabelsBatch,
  type LabelTarget,
} from "../db/queries/labels.js";
import { bindParamLimit, chunk } from "../lib/chunk.js";
import type { EntityModule } from "./types.js";

/**
 * What a bulk write is about to overwrite, as the bulk writes that put it
 * back. Read before the write; a row already as the write leaves it is in
 * neither. Rows that go back to the same values share one entry.
 */
export const patchUndoSchema = z.array(
  z.object({
    ids: z.array(z.number().int()),
    patch: z.record(z.string(), z.unknown()),
  })
);

export const labelsUndoSchema = z.array(
  z.object({
    ids: z.array(z.number().int()),
    add: z.array(z.number().int()),
    remove: z.array(z.number().int()),
  })
);

/** One entry per distinct value, holding every id it was given with. */
function groupByValue<T extends object>(
  entries: Iterable<readonly [number, T]>
): ({ ids: number[] } & T)[] {
  const groups = new Map<string, { ids: number[] } & T>();
  for (const [id, value] of entries) {
    const key = JSON.stringify(value);
    const group = groups.get(key);
    if (group) group.ids.push(id);
    else groups.set(key, { ids: [id], ...value });
  }
  return [...groups.values()];
}

export async function patchUndo(
  m: EntityModule,
  ids: readonly number[],
  body: unknown
): Promise<z.infer<typeof patchUndoSchema>> {
  const { fields: bag, ...patch } = body as Record<string, unknown> & {
    fields?: Record<string, unknown>;
  };
  const known = getColumns(m.table);
  const columns = Object.fromEntries(
    Object.entries(known).filter(([name]) => patch[name] !== undefined)
  );
  const names = Object.keys(columns);
  const fieldKeys = Object.keys(bag ?? {});
  if (ids.length === 0 || names.length + fieldKeys.length === 0) return [];

  const rows: Record<string, unknown>[] = [];
  for (const batch of chunk([...ids], bindParamLimit())) {
    rows.push(
      ...(await db
        .select({ ...columns, entityId: m.table.id })
        .from(m.table)
        .where(inArray(m.table.id, batch))
        .orderBy(m.table.id))
    );
  }
  const bags =
    m.customFields && fieldKeys.length > 0
      ? await valuesFor(m.customFields, ids)
      : new Map<number, Record<string, unknown>>();

  const entries: [number, { patch: Record<string, unknown> }][] = [];
  for (const row of rows) {
    const id = row.entityId as number;
    const before = Object.fromEntries(names.map((name) => [name, row[name]]));
    const held = bags.get(id) as Record<string, unknown> | undefined;
    const fields = Object.fromEntries(
      fieldKeys.map((key) => [key, held?.[key] ?? null])
    );
    const same = (was: unknown, now: unknown) =>
      JSON.stringify(was ?? null) === JSON.stringify(now ?? null);
    if (
      names.every((name) => same(before[name], patch[name])) &&
      fieldKeys.every((key) => same(fields[key], bag?.[key]))
    )
      continue;
    entries.push([
      id,
      { patch: fieldKeys.length > 0 ? { ...before, fields } : before },
    ]);
  }
  return groupByValue(entries);
}

export async function labelsUndo(
  target: LabelTarget,
  ids: number[],
  { add, remove }: { add: number[]; remove: number[] }
): Promise<z.infer<typeof labelsUndoSchema>> {
  const held = await getEntityLabelsBatch(target, ids);
  const entries: [number, { add: number[]; remove: number[] }][] = [];
  for (const id of ids) {
    const had = new Set((held.get(id) ?? []).map((label) => label.id));
    const undo = {
      add: remove.filter((label) => had.has(label)),
      remove: add.filter((label) => !had.has(label)),
    };
    if (undo.add.length + undo.remove.length > 0) entries.push([id, undo]);
  }
  return groupByValue(entries);
}
