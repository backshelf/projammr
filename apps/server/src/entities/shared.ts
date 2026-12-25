import { and, eq, inArray } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import type { ZodObject, ZodType } from "zod";
import { db, type Tx } from "../db/index.js";
import { recordActivityDiffs } from "../db/queries/activity.js";
import {
  assertScoped,
  type MemberRole,
  type ProjectResolution,
} from "../db/queries/authorization.js";
import {
  fieldBagOf,
  type FieldChange,
  type FieldWriteBag,
  resolveFieldWrites,
  setValues,
  valuesFor,
} from "../db/queries/custom-fields.js";
import type { BulkSelection, Paginated } from "../db/queries/pagination.js";
import type { CustomFieldKind } from "../db/schema/custom-fields.js";
import type {
  AttachmentJoin,
  EntityKind,
  EntityList,
  EntityModule,
  EntityRow,
  HeldValues,
} from "./types.js";

/**
 * The implementations every entity module composes rather than writes: the
 * project resolver, the in-project assertion, the activity target and the
 * two type-erasing constructors the registry stores modules as.
 */

/** Reads the project a row belongs to. `null` when the row is not there. */
function scopedResolver(
  table: PgTable & { id: PgColumn },
  projectColumn: PgColumn
): (id: number) => Promise<ProjectResolution> {
  return async (id) => {
    if (!Number.isInteger(id)) return null;
    const [row] = await db
      .select({ projectId: projectColumn })
      .from(table)
      .where(eq(table.id, id));
    // `Number(null)` is `0`, a real project id — a row whose project column
    // itself reads null (never true for a registered entity today, but not
    // something to coerce away silently) must still answer "no project".
    if (!row || row.projectId == null) return null;
    return Number(row.projectId);
  };
}

/** Every id must name a row of `table` inside the project; 404 otherwise. */
function scopedAssert(
  table: PgTable & { id: PgColumn },
  projectColumn: PgColumn,
  label: string
): (
  ids: readonly (number | null | undefined)[],
  projectId: number,
  what?: string
) => Promise<void> {
  return (ids, projectId, what) =>
    assertScoped(table, table.id, projectColumn, ids, projectId, what ?? label);
}

/** An entity names itself in the activity feed. */
function selfActivityTarget(
  kind: EntityKind,
  projectIdFor: (id: number) => Promise<ProjectResolution>
): (
  id: number
) => Promise<{ entityType: EntityKind; entityId: number } | null> {
  return async (id) =>
    (await projectIdFor(id)) == null
      ? null
      : { entityType: kind, entityId: id };
}

/** A scoped row names the project it belongs to. */
export const projectIdOfScopedRow = (row: EntityRow): number =>
  (row as EntityRow & { projectId: number }).projectId;

/** A project is its own scope. */
export const projectIdOfSelf = (row: EntityRow): number => row.id;

/**
 * The API reference group an entity's routes are listed under — the ones
 * every entity shares and the ones only it has alike.
 */
export const entityTag = (m: Pick<EntityModule, "label">): string =>
  `${m.label}s`;

/**
 * The typed definition of one entity module. `defineEntity` erases the row,
 * create and patch types so the registry can hold four modules of different
 * shapes; every module is still written and checked against its own types.
 */
type EntitySpec<Row extends EntityRow, Create, Edit> = Omit<
  EntityModule,
  | "projectIdFor"
  | "activityTarget"
  | "assertInProject"
  | "assetSources"
  | "load"
  | "row"
  | "create"
  | "update"
  | "remove"
  | "assertWritable"
  | "projectIdOfRow"
  | "recordsDelete"
  | "schemas"
> & {
  /**
   * The create and edit schemas are tied to the types the module's own
   * functions take, so a body that parses is a body they accept.
   */
  schemas: {
    row: ZodObject;
    detail: ZodType;
    create: ZodType<Create>;
    edit: ZodType<Edit>;
  };
  /** Defaults to true; only a project's own deletion goes unrecorded. */
  recordsDelete?: boolean;
  load(id: number, role: MemberRole): Promise<unknown>;
  row(id: number, tx?: Tx): Promise<Row | undefined>;
  create(data: Create, actor: { userId: string }, tx?: Tx): Promise<Row>;
  update(id: number, patch: Edit, tx?: Tx): Promise<Row>;
  remove(id: number, actorId: string | null): Promise<Row>;
  projectIdOfRow(row: Row): number;
  /** Defaults to no check, for an entity whose bodies name no foreign row. */
  assertWritable?(
    body: Partial<Create & Edit>,
    projectId: number
  ): Promise<void>;
  /** Defaults to the attachment join alone. */
  assetSources?: AttachmentJoin[];
};

/**
 * Builds a module from its typed definition. The casts are the one place the
 * server crosses from "this route validated its body against this module's
 * schema" to "the registry holds modules of every shape"; each is applied to a
 * value the module's own schema has already parsed.
 */
export function defineEntity<Row extends EntityRow, Create, Edit>(
  spec: EntitySpec<Row, Create, Edit>
): EntityModule {
  const projectIdFor = scopedResolver(spec.table, spec.projectColumn);

  const module: EntityModule = {
    ...spec,
    recordsDelete: spec.recordsDelete ?? true,
    projectIdFor,
    activityTarget: selfActivityTarget(spec.kind, projectIdFor),
    assertInProject: scopedAssert(spec.table, spec.projectColumn, spec.label),
    assetSources:
      spec.assetSources ?? (spec.attachments ? [spec.attachments] : []),
    load: spec.load,
    row: spec.row,
    create: (data, actor, tx) => spec.create(data as Create, actor, tx),
    update: (id, patch, tx) => spec.update(id, patch as Edit, tx),
    remove: spec.remove,
    projectIdOfRow: (row) => spec.projectIdOfRow(row as Row),
    assertWritable: async (body, projectId) => {
      await spec.assertWritable?.(body as Partial<Create & Edit>, projectId);
    },
  };
  return spec.customFields
    ? withCustomFields(module, spec.customFields)
    : module;
}

/** A write body's `fields` bag, and the body without it. */
function splitFieldWrites(body: unknown): {
  bag: FieldWriteBag | undefined;
  columns: Record<string, unknown>;
} {
  const { fields, ...columns } = (body ?? {}) as Record<string, unknown> & {
    fields?: FieldWriteBag;
  };
  return { bag: fields, columns };
}

/**
 * The module of a kind with custom fields: its writes take a `fields` bag,
 * which the module's own functions never see, and its rows answer with the
 * entity's bag. Every REST route and MCP tool that writes an entity goes
 * through these, so none of them handles the bag itself.
 */
function withCustomFields(
  module: EntityModule,
  kind: CustomFieldKind
): EntityModule {
  const withBag = async (row: EntityRow, tx?: Tx) => ({
    ...row,
    fields: await fieldBagOf(kind, row.id, tx),
  });

  return {
    ...module,
    list: module.list && withFieldBulkWrites(module.list, kind, module),
    assertWritable: async (body, projectId) => {
      await module.assertWritable(body, projectId);
      await resolveFieldWrites(kind, projectId, splitFieldWrites(body).bag);
    },
    row: async (id, tx) => {
      const row = await module.row(id, tx);
      return row && withBag(row, tx);
    },
    create: async (data, actor, existingTx) => {
      const { bag, columns } = splitFieldWrites(data);
      const hasFields = bag != null && Object.keys(bag).length > 0;
      const run = async (tx: Tx) => {
        const row = await module.create(columns, actor, tx);
        if (hasFields) {
          await setValues(kind, module.projectIdOfRow(row), [row.id], bag, tx);
        }
        return withBag(row, tx);
      };
      return existingTx ? run(existingTx) : db.transaction(run);
    },
    update: async (id, patch, existingTx) => {
      const { bag, columns } = splitFieldWrites(patch);
      const hasColumns = Object.keys(columns).length > 0;
      const hasFields = bag != null && Object.keys(bag).length > 0;
      const run = async (tx: Tx) => {
        // A fields-only patch bumps `updatedAt` so recency sorting and
        // `getQuietTracks` reflect the edit; an empty patch leaves it as-is.
        const row = hasColumns
          ? await module.update(id, columns, tx)
          : hasFields
            ? await module.update(id, { updatedAt: new Date() }, tx)
            : await module.row(id, tx);
        if (!row) throw new HTTPException(404);
        if (hasFields) {
          await setValues(kind, module.projectIdOfRow(row), [id], bag, tx);
        }
        return withBag(row, tx);
      };
      return existingTx ? run(existingTx) : db.transaction(run);
    },
  };
}

/** Whether a row's custom values are the ones `fields` names, null for none. */
const holdsFields = (
  bag: Record<string, unknown> | undefined,
  fields: Record<string, unknown>
): boolean =>
  Object.entries(fields).every(
    ([key, value]) => (bag?.[key] ?? null) === value
  );

/**
 * A listing whose bulk patch may carry a `fields` bag. Selection, row locks,
 * column updates (plus `updatedAt` bump), and custom-field writes share one
 * transaction, and column + field changes merge into one `updated` activity
 * entry per entity.
 */
function withFieldBulkWrites(
  list: EntityList,
  kind: CustomFieldKind,
  module: EntityModule
): EntityList {
  return {
    ...list,
    bulkUpdate: async (projectId, selection, patch, actorId, held) => {
      const { bag = {}, columns } = splitFieldWrites(patch);
      const hasFields = Object.keys(bag).length > 0;
      if (!hasFields && !held?.fields) {
        return list.bulkUpdate(projectId, selection, columns, actorId, held);
      }

      const hasColumns = Object.keys(columns).length > 0;
      const { beforeById, afterRows, changes } = await db.transaction(
        async (tx) => {
          const ids = await list.selectIds(projectId, selection, tx);
          if (ids.length === 0) {
            return {
              beforeById: new Map<number, EntityRow>(),
              afterRows: [] as EntityRow[],
              changes: new Map<number, FieldChange>(),
            };
          }

          // Lock the matched rows inside the transaction so a concurrent delete
          // cannot race between selection and `setValues`.
          const beforeRows = (await tx
            .select()
            .from(module.table)
            .where(
              and(
                eq(module.projectColumn, projectId),
                inArray(module.table.id, ids),
                held?.where
              )
            )
            .for("update")) as EntityRow[];
          let lockedIds = beforeRows.map((row) => row.id);
          if (held?.fields) {
            const bags = await valuesFor(kind, lockedIds, tx);
            lockedIds = lockedIds.filter((id) =>
              holdsFields(bags.get(id), held.fields!)
            );
          }
          if (lockedIds.length === 0) {
            return {
              beforeById: new Map<number, EntityRow>(),
              afterRows: [] as EntityRow[],
              changes: new Map<number, FieldChange>(),
            };
          }

          const columnPatch = hasColumns
            ? { ...columns, updatedAt: new Date() }
            : { updatedAt: new Date() };
          const afterRows = (await tx
            .update(module.table)
            .set(columnPatch as Record<string, unknown>)
            .where(inArray(module.table.id, lockedIds))
            .returning()) as EntityRow[];

          const changes = await setValues(kind, projectId, lockedIds, bag, tx);
          return {
            beforeById: new Map(beforeRows.map((row) => [row.id, row])),
            afterRows,
            changes,
          };
        }
      );

      await recordActivityDiffs(
        afterRows.map((after) => {
          const fieldChange = changes.get(after.id);
          return {
            projectId,
            entityType: kind,
            entityId: after.id,
            userId: actorId,
            ignoredFields: module.activityIgnoredFields,
            before: {
              ...(beforeById.get(after.id) ?? after),
              ...(fieldChange ? { fields: fieldChange.before } : {}),
            },
            after: {
              ...after,
              ...(fieldChange ? { fields: fieldChange.after } : {}),
            },
          };
        })
      );

      return { updated: afterRows.length };
    },
  };
}

/** The typed definition of an entity's project-scoped listing. */
type ListSpec<Query, Row, Summary, Patch> = {
  querySchema: EntityList["querySchema"];
  filterParams: EntityList["filterParams"];
  sortColumns: readonly string[];
  groupColumns: readonly string[];
  rowSchema: EntityList["rowSchema"];
  summarySchema: EntityList["summarySchema"];
  patchSchema: EntityList["patchSchema"];
  page(projectId: number, query: Query): Promise<Paginated<Row>>;
  summaries(projectId: number): Promise<Summary[]>;
  bulkUpdate(
    projectId: number,
    selection: BulkSelection,
    patch: Patch,
    actorId: string,
    held?: HeldValues
  ): Promise<{ updated: number }>;
  bulkDelete(
    projectId: number,
    selection: BulkSelection,
    actorId: string
  ): Promise<number[]>;
  selectIds(
    projectId: number,
    selection: BulkSelection,
    tx?: Tx
  ): Promise<number[]>;
};

/** Erases a listing's query and patch types the same way `defineEntity` does. */
export function defineList<Query, Row, Summary, Patch>(
  spec: ListSpec<Query, Row, Summary, Patch>
): EntityList {
  return {
    ...spec,
    page: (projectId, query) => spec.page(projectId, query as Query),
    bulkUpdate: (projectId, selection, patch, actorId, held) =>
      spec.bulkUpdate(projectId, selection, patch as Patch, actorId, held),
  };
}
