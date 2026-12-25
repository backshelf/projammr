import { and, getColumns, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/index.js";
import { fieldType } from "../db/queries/custom-field-types.js";
import {
  type FieldWriteBag,
  resolveFieldWrites,
  valuesFor,
} from "../db/queries/custom-fields.js";
import {
  getEntityLabelsBatch,
  type LabelTarget,
} from "../db/queries/labels.js";
import { bindParamLimit, chunk } from "../lib/chunk.js";
import type { EntityModule, HeldValues } from "./types.js";

/**
 * What a bulk write is about to overwrite, as the bulk writes that put it
 * back. Read before the write; a row already as the write leaves it is in
 * neither. Rows that go back to the same values share one entry.
 *
 * A patch's `expected` is what the write set, which its undo sends along so
 * that a row changed again since keeps the newer value ({@link heldValuesOf}).
 * Labels need none: putting one back or taking one off again never touches
 * another, so nothing newer is lost.
 */
export const patchUndoSchema = z.array(
  z.object({
    ids: z.array(z.number().int()),
    patch: z.record(z.string(), z.unknown()),
    expected: z.record(z.string(), z.unknown()),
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

type Values = Record<string, unknown> & { fields?: Record<string, unknown> };

/** The part of a patch that is compared, its custom values as they are stored. */
async function writtenValues(
  m: EntityModule,
  projectId: number,
  body: unknown
): Promise<Values> {
  const { fields: bag, ...patch } = body as Values;
  const known = getColumns(m.table);
  const values: Values = Object.fromEntries(
    Object.entries(patch).filter(
      ([name, value]) => name in known && value !== undefined
    )
  );
  if (m.customFields && bag && Object.keys(bag).length > 0) {
    values.fields = Object.fromEntries(
      (
        await resolveFieldWrites(
          m.customFields,
          projectId,
          bag as FieldWriteBag
        )
      ).map(({ key, field, value }) => [
        key,
        value === null ? null : fieldType(field).read(value),
      ])
    );
  }
  return values;
}

/** What each row holds now in the columns and custom fields `written` names. */
async function heldValues(
  m: EntityModule,
  ids: readonly number[],
  written: Values
): Promise<[number, Values][]> {
  const { fields, ...columns } = written;
  const names = Object.keys(columns);
  const known = getColumns(m.table);
  const rows: Record<string, unknown>[] = [];
  for (const batch of chunk([...ids], bindParamLimit())) {
    rows.push(
      ...(await db
        .select({
          ...Object.fromEntries(names.map((name) => [name, known[name]])),
          entityId: m.table.id,
        })
        .from(m.table)
        .where(inArray(m.table.id, batch))
        .orderBy(m.table.id))
    );
  }
  const bags =
    m.customFields && fields ? await valuesFor(m.customFields, ids) : undefined;

  return rows.map((row) => {
    const id = row.entityId as number;
    const held: Values = Object.fromEntries(
      names.map((name) => [name, row[name]])
    );
    if (fields) {
      const bag = bags?.get(id);
      held.fields = Object.fromEntries(
        Object.keys(fields).map((key) => [key, bag?.[key] ?? null])
      );
    }
    return [id, held];
  });
}

const sameValues = (a: Values, b: Values): boolean =>
  Object.keys(b).every((key) =>
    key === "fields"
      ? sameValues(a.fields ?? {}, b.fields ?? {})
      : JSON.stringify(a[key] ?? null) === JSON.stringify(b[key] ?? null)
  );

export async function patchUndo(
  m: EntityModule,
  projectId: number,
  ids: readonly number[],
  body: unknown
): Promise<z.infer<typeof patchUndoSchema>> {
  const expected = await writtenValues(m, projectId, body);
  if (ids.length === 0 || Object.keys(expected).length === 0) return [];
  return groupByValue(
    (await heldValues(m, ids, expected))
      .filter(([, held]) => !sameValues(held, expected))
      .map(([id, patch]) => [id, { patch, expected }] as const)
  );
}

/** `expected`, a bulk patch, as what a row must still hold to be written. */
export async function heldValuesOf(
  m: EntityModule,
  projectId: number,
  expected: unknown
): Promise<HeldValues> {
  const { fields, ...columns } = await writtenValues(m, projectId, expected);
  const known = getColumns(m.table);
  return {
    where: and(
      ...Object.entries(columns).map(([name, value]) => {
        const column = known[name]!;
        return sql`${column} is not distinct from ${sql.param(value, column)}`;
      })
    ),
    fields,
  };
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
