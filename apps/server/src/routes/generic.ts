import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import type { AuthedEnv } from "../auth.js";
import { db } from "../db/index.js";
import { detachAsset } from "../db/queries/assets.js";
import {
  assertLabelsInProject,
  bulkSetEntityLabels,
  bulkSetEntityLabelsSchema,
  labelIdsForNames,
  setEntityLabels,
  setEntityLabelsSchema,
} from "../db/queries/labels.js";
import {
  assertTargetMovable,
  bulkMoveSchema,
  type MovableKind,
  movedRowSchema,
  moveEntities,
  moveEntitySchema,
  movePreviewSchema,
  moveReportSchema,
  previewMove,
} from "../db/queries/move.js";
import {
  bulkDeletedRowsSchema,
  bulkDeleteSchema,
  bulkSelectionSchema,
  paginatedResponseSchema,
} from "../db/queries/pagination.js";
import { hasTrash } from "../db/queries/trash.js";
import { assets } from "../db/schema/assets.js";
import { assertInProject } from "../db/queries/authorization.js";
import { isForeignKeyViolation } from "../db/unique-violation.js";
import { labelSchema } from "../db/schema/labels.js";
import { entityModules } from "../entities/index.js";
import {
  heldValuesOf,
  labelsUndo,
  labelsUndoSchema,
  patchUndo,
  patchUndoSchema,
} from "../entities/bulk-undo.js";
import { entityTag } from "../entities/shared.js";
import type { EntityModule } from "../entities/types.js";
import {
  describer,
  idParam,
  idParams,
  messageSchema,
  positiveInt4,
  respond,
  respondMessage,
  validator,
} from "../lib/http.js";
import { log } from "../lib/log.js";
import {
  gatedProject,
  gatedRole,
  requireRole,
} from "../middleware/authorize-project.js";
import { bulkMoveRateLimit, moveRateLimit } from "../middleware/rate-limit.js";
import {
  logArchives,
  logCreate,
  logDelete,
  logDeletes,
  logUpdate,
} from "./activity-log.js";

const logger = log("entities");

const labelsSchema = z.array(labelSchema);
const UNDO_DESCRIPTION =
  "The writes to this same route that put the rows back as they were.";
const bulkPatchedSchema = z.object({
  updated: z.number(),
  undo: patchUndoSchema.describe(UNDO_DESCRIPTION),
});
const bulkLabelledSchema = z.object({
  updated: z.number(),
  undo: labelsUndoSchema.describe(UNDO_DESCRIPTION),
});
const movedCountSchema = moveReportSchema.extend({ moved: z.number() });
const bulkArchiveSchema = bulkDeleteSchema;
const bulkDuplicateSchema = bulkDeleteSchema;
const duplicateSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('The copy\'s title; "<title> (copy)" when absent'),
});
/** The most rows one request copies: a slip on select-all stays a small one. */
const MAX_DUPLICATES = 50;
const duplicatedSchema = z.object({
  ids: z.array(z.number().int()).describe("The new rows, in id order"),
});
const bulkArchivedSchema = z.object({
  ids: z
    .array(z.number().int())
    .describe(
      "The rows the call changed; rows already in the state are left out"
    ),
  sessionCount: z
    .number()
    .int()
    .describe("How many sessions belong to the rows that changed"),
});

/**
 * The `/bulk*` routes every listable entity has, mounted ahead of the
 * entity's own router (`routes/entities.ts`) rather than after it like
 * {@link genericRoutes}: every one of them is a literal path (`/bulk`,
 * `/bulk/move`), and an entity's own dynamic `/:id/move` would otherwise read
 * `bulk` as an id and 400 before this ever got a look in. Splitting it out
 * costs nothing for the routes that stay in `genericRoutes`: their shapes
 * don't collide with anything an entity router defines, which is why the
 * entity router could mount first for them in the first place.
 */
export function genericBulkRoutes(m: EntityModule): Hono<AuthedEnv> {
  const app = new Hono<AuthedEnv>();
  const { describe } = describer(entityTag(m));
  const one = m.label.toLowerCase();
  if (!m.list) return app;
  const { list } = m;

  app.patch(
    "/bulk",
    describe(
      `Apply one patch to many ${one}s. Select rows by \`ids\`, or by ` +
        "`all: true` plus the same filters the paginated list takes. " +
        "`projectId` scopes the write. With `expected`, a row that no " +
        "longer holds every value it names is left alone and not counted, " +
        "which is how an undo spares what has changed since; it answers no " +
        "`undo` of its own.",
      { schema: bulkPatchedSchema, description: `${m.label}s updated` },
      400,
      404
    ),
    validator(
      "json",
      z.object({
        projectId: z.coerce.number().int(),
        selection: bulkSelectionSchema,
        patch: list.patchSchema,
        expected: list.patchSchema.optional(),
      })
    ),
    async (c) => {
      const { selection, patch, expected } = c.req.valid("json");
      const projectId = gatedProject(c);
      await m.assertWritable(patch, projectId);
      const held =
        expected === undefined
          ? undefined
          : await heldValuesOf(m, projectId, expected);
      const undo = held
        ? []
        : await patchUndo(
            m,
            projectId,
            await list.selectIds(projectId, selection),
            patch
          );
      const { updated } = await list.bulkUpdate(
        projectId,
        selection,
        patch,
        c.get("user").id,
        held
      );
      return respond(c, bulkPatchedSchema, { updated, undo });
    }
  );

  app.delete(
    "/bulk",
    describe(
      `${hasTrash(m.kind) ? `Move many ${one}s to their project's trash` : `Delete many ${one}s`}. ` +
        "Select rows by `ids`, or by `all: true` " +
        "plus the same filters the paginated list takes. Assets stay: they " +
        "belong to the project, not the row.",
      { schema: bulkDeletedRowsSchema, description: `${m.label}s deleted` },
      400,
      404
    ),
    validator("json", bulkDeleteSchema),
    async (c) => {
      const projectId = gatedProject(c);
      const ids = await list.bulkDelete(
        projectId,
        c.req.valid("json").selection,
        c.get("user").id
      );
      await logDeletes(c, m.kind, projectId, ids);
      return respond(c, bulkDeletedRowsSchema, { deleted: ids.length, ids });
    }
  );

  if (m.move) {
    const kind = m.kind as MovableKind;

    app.on("POST", "/bulk/move", bulkMoveRateLimit);

    app.post(
      "/bulk/move",
      describe(
        `Move many ${one}s into another project. Select rows by \`ids\`, or ` +
          "by `all: true` plus the same filters the paginated list takes. " +
          "The caller must be an editor in both projects. Custom values the " +
          "target has no field for are listed in `droppedFields`. A priority " +
          "level the target's scale has no level of that name for becomes " +
          "the target's default, listed in `priorityFallbacks`.",
        { schema: movedCountSchema, description: `${m.label}s moved` },
        400,
        404
      ),
      validator("json", bulkMoveSchema),
      async (c) => {
        const { selection, targetProjectId } = c.req.valid("json");
        const sourceProjectId = gatedProject(c);
        const actorId = c.get("user").id;
        await assertTargetMovable(sourceProjectId, targetProjectId, actorId);
        const ids = await list.selectIds(sourceProjectId, selection);
        if (ids.length === 0) {
          return respond(c, movedCountSchema, {
            moved: 0,
            droppedFields: [],
            priorityFallbacks: [],
          });
        }

        const moved = await moveEntities(
          kind,
          ids,
          sourceProjectId,
          targetProjectId,
          actorId
        );
        return respond(c, movedCountSchema, {
          moved: moved.ids.length,
          droppedFields: moved.droppedFields,
          priorityFallbacks: moved.priorityFallbacks,
        });
      }
    );

    app.post(
      "/bulk/move/preview",
      describe(
        `Preview a bulk move of ${one}s. Answers the custom values moving ` +
          "them into another project would drop, without moving anything. " +
          "Takes the body `POST /bulk/move` takes and runs its checks.",
        { schema: movePreviewSchema, description: "Move previewed" },
        400,
        403,
        404
      ),
      validator("json", bulkMoveSchema),
      async (c) => {
        const { selection, targetProjectId } = c.req.valid("json");
        const sourceProjectId = gatedProject(c);
        const actorId = c.get("user").id;
        await assertTargetMovable(sourceProjectId, targetProjectId, actorId);
        const ids = await list.selectIds(sourceProjectId, selection);
        const droppedFields =
          ids.length === 0
            ? []
            : await previewMove(
                kind,
                ids,
                sourceProjectId,
                targetProjectId,
                actorId
              );
        return respond(c, movePreviewSchema, { droppedFields });
      }
    );
  }

  if (m.duplicate) {
    const { duplicate } = m;
    app.post(
      "/bulk/duplicate",
      describe(
        `Copy many ${one}s, up to ${MAX_DUPLICATES} at a time, as ` +
          `\`POST ${m.mountPath}/{id}/duplicate\` does one. Select rows by ` +
          "`ids`, or by `all: true` plus the same filters the paginated " +
          "list takes.",
        {
          status: 201,
          schema: duplicatedSchema,
          description: `${m.label}s copied`,
        },
        400,
        404
      ),
      validator("json", bulkDuplicateSchema),
      async (c) => {
        const projectId = gatedProject(c);
        const selected = await list.selectIds(
          projectId,
          c.req.valid("json").selection
        );
        if (selected.length > MAX_DUPLICATES) {
          throw new HTTPException(400, {
            message: `Duplicate up to ${MAX_DUPLICATES} ${one}s at a time`,
          });
        }
        const ids = await db.transaction(async (tx) => {
          const copies: number[] = [];
          for (const id of selected) copies.push((await duplicate(id, tx)).id);
          return copies;
        });
        for (const id of ids) await logCreate(c, m.kind, projectId, id);
        return respond(c, duplicatedSchema, { ids }, 201);
      }
    );
  }

  if (m.archive) {
    const { archive } = m;

    for (const [verb, archived] of [
      ["archive", true],
      ["unarchive", false],
    ] as const) {
      app.post(
        `/bulk/${verb}`,
        describe(
          `${archived ? "Archive" : "Unarchive"} many ${one}s. Select rows by ` +
            "`ids`, or by `all: true` plus the same filters the paginated " +
            "list takes. Rows already " +
            `${archived ? "archived" : "live"} are left alone and left out ` +
            "of the answer.",
          {
            schema: bulkArchivedSchema,
            description: `${m.label}s ${archived ? "archived" : "unarchived"}`,
          },
          400,
          404
        ),
        validator("json", bulkArchiveSchema),
        async (c) => {
          const projectId = gatedProject(c);
          const selected = await list.selectIds(
            projectId,
            c.req.valid("json").selection
          );
          const changed = await archive.set(selected, archived);
          await logArchives(
            c,
            m.kind,
            projectId,
            changed.ids,
            archived ? "archived" : "unarchived"
          );
          return respond(c, bulkArchivedSchema, changed);
        }
      );
    }
  }

  if (m.labels) {
    const target = m.labels;

    app.patch(
      "/bulk/labels",
      describe(
        `Add or remove labels across many ${one}s. Select rows by \`ids\`, ` +
          "or by `all: true` plus the same filters the paginated list " +
          "takes. Every other label a row carries is left alone.",
        { schema: bulkLabelledSchema, description: `${m.label}s updated` },
        400,
        404
      ),
      validator(
        "json",
        z
          .object({
            projectId: z.coerce.number().int(),
            selection: bulkSelectionSchema,
          })
          .extend(bulkSetEntityLabelsSchema.shape)
      ),
      async (c) => {
        const { selection, remove, names, ...body } = c.req.valid("json");
        const projectId = gatedProject(c);

        const overlap = body.add.filter((id) => remove.includes(id));
        if (overlap.length > 0) {
          throw new HTTPException(400, {
            message: "A label cannot be both added and removed",
          });
        }
        await assertLabelsInProject(projectId, [...body.add, ...remove]);

        const ids = await list.selectIds(projectId, selection);
        if (ids.length === 0) {
          return respond(c, bulkLabelledSchema, { updated: 0, undo: [] });
        }
        const add = [
          ...new Set([
            ...body.add,
            ...(await labelIdsForNames(projectId, names)),
          ]),
        ];
        const undo = await labelsUndo(target, ids, { add, remove });

        const updated = await bulkSetEntityLabels(
          projectId,
          target,
          ids,
          { add, remove },
          c.get("user").id
        );
        return respond(c, bulkLabelledSchema, { updated, undo });
      }
    );
  }

  return app;
}

/**
 * The routes every entity has, built from what its module declares. A kind
 * that gains a feature — labels, attachments, a project-scoped listing —
 * gains its routes by declaring it, not by having them written out again.
 * The `/bulk*` routes are {@link genericBulkRoutes}, mounted separately.
 */
export function genericRoutes(m: EntityModule): Hono<AuthedEnv> {
  const app = new Hono<AuthedEnv>();
  const { describe, describeRaw } = describer(entityTag(m));
  const one = m.label.toLowerCase();

  app.post(
    "/",
    describe(
      `Create a ${one}`,
      { status: 201, schema: m.schemas.row, description: `${m.label} created` },
      400,
      404,
      409
    ),
    validator("json", m.schemas.create),
    async (c) => {
      const data = c.req.valid("json");
      // A create that names no project is not scoped to one; `authorizeProject`
      // has already refused the case where it names another member's.
      const projectId = c.get("projectId");
      if (projectId != null) await m.assertWritable(data, projectId);

      const row = await m.create(data, { userId: c.get("user").id });
      logger.info(`created ${one}`, {
        id: row.id,
        projectId: m.projectIdOfRow(row),
      });
      await logCreate(c, m.kind, m.projectIdOfRow(row), row.id);
      return respond(c, m.schemas.row, row, 201);
    }
  );

  app.get(
    "/:id",
    describe(
      `Get a ${one}`,
      { schema: m.schemas.detail, description: `${m.label} fetched` },
      400,
      403,
      404
    ),
    idParam(),
    async (c) =>
      respond(
        c,
        m.schemas.detail,
        await m.load(c.req.valid("param").id, gatedRole(c))
      )
  );

  app.patch(
    "/:id",
    describe(
      `Partially update a ${one}`,
      { schema: m.schemas.row, description: `${m.label} updated` },
      400,
      404
    ),
    idParam(),
    validator("json", m.schemas.edit),
    async (c) => {
      const { id } = c.req.valid("param");
      const patch = c.req.valid("json");
      await m.assertWritable(patch, gatedProject(c));

      const before = await m.row(id);
      const after = await m.update(id, patch);
      if (before)
        await logUpdate(
          c,
          m.kind,
          id,
          m.projectIdOfRow(after),
          before,
          after,
          m.activityIgnoredFields
        );
      return respond(c, m.schemas.row, after);
    }
  );

  const deleteDescription = hasTrash(m.kind)
    ? `Move a ${one} to its project's trash`
    : `Delete a ${one}`;
  app.delete(
    "/:id",
    describeRaw(
      deleteDescription,
      { status: 204, description: `${m.label} deleted` },
      400,
      404
    ),
    idParam(),
    requireRole(m.deleteRole ?? "editor"),
    async (c) => {
      const deleted = await m.remove(c.req.valid("param").id, c.get("user").id);
      if (m.recordsDelete) {
        await logDelete(c, m.kind, m.projectIdOfRow(deleted), deleted.id);
      }
      return c.body(null, 204);
    }
  );

  const { duplicate } = m;
  if (duplicate) {
    app.post(
      "/:id/duplicate",
      describe(
        `Copy a ${one} within its project: its own details, labels and ` +
          "custom fields, but no codes, release date, audio, sessions, " +
          "attachments or comments. The copy is live even when the original " +
          "is archived.",
        {
          status: 201,
          schema: m.schemas.row,
          description: `${m.label} copied`,
        },
        400,
        404
      ),
      idParam(),
      validator("json", duplicateSchema),
      async (c) => {
        const { id } = c.req.valid("param");
        const { title } = c.req.valid("json");
        const copy = await db.transaction((tx) => duplicate(id, tx, title));
        await logCreate(c, m.kind, gatedProject(c), copy.id);
        return respond(c, m.schemas.row, (await m.row(copy.id)) ?? copy, 201);
      }
    );
  }

  if (m.labels) {
    const target = m.labels;
    app.put(
      "/:id/labels",
      describe(
        `Replace a ${one}'s full label set. \`labelIds\` reference existing ` +
          "project labels; `names` create (or reuse) labels in the project.",
        { schema: labelsSchema, description: "Labels set" },
        400,
        404
      ),
      idParam(),
      validator("json", setEntityLabelsSchema),
      async (c) =>
        respond(
          c,
          labelsSchema,
          await setEntityLabels(
            gatedProject(c),
            target,
            c.req.valid("param").id,
            c.req.valid("json"),
            c.get("user").id
          )
        )
    );
  }

  if (m.move) {
    const move = m.move;
    const kind = m.kind as MovableKind;
    const movedSchema = movedRowSchema(m.schemas.row);

    app.on("POST", "/:id/move", moveRateLimit);

    app.post(
      "/:id/move",
      describe(
        `Move a ${one} into another project. Exclusive child rows and assets ` +
          "follow it; shared links stay behind. Custom values carry onto the " +
          "target's field of the same name and type; `droppedFields` names " +
          "the rest. A priority level the target's scale has no level of " +
          "that name for becomes the target's default, listed in " +
          "`priorityFallbacks`. The caller must be an editor in both projects.",
        { schema: movedSchema, description: `${m.label} moved` },
        400,
        403,
        404
      ),
      idParam(),
      validator("json", moveEntitySchema),
      async (c) =>
        respond(
          c,
          movedSchema,
          await move(
            c.req.valid("param").id,
            c.req.valid("json").projectId,
            c.get("user").id
          )
        )
    );

    app.post(
      "/:id/move/preview",
      describe(
        `Preview moving a ${one}. Answers the custom values moving it into ` +
          "another project would drop, without moving it. Takes the body " +
          "`POST /:id/move` takes and runs its checks.",
        { schema: movePreviewSchema, description: "Move previewed" },
        400,
        403,
        404
      ),
      idParam(),
      validator("json", moveEntitySchema),
      async (c) =>
        respond(c, movePreviewSchema, {
          droppedFields: await previewMove(
            kind,
            [c.req.valid("param").id],
            gatedProject(c),
            c.req.valid("json").projectId,
            c.get("user").id
          ),
        })
    );
  }

  if (m.attachments?.link) {
    const { link } = m.attachments;
    app.post(
      "/:id/attachments",
      describe(
        `Attach an asset to a ${one}`,
        {
          status: 201,
          schema: messageSchema,
          description: "Asset attached successfully",
        },
        400,
        404,
        409
      ),
      idParam(),
      validator("json", z.object({ assetId: positiveInt4 })),
      async (c) => {
        const { assetId } = c.req.valid("json");
        await assertInProject(assets, [assetId], gatedProject(c), "Asset");

        // A duplicate removal may delete the asset between the pre-check and
        // this insert; asking the pre-check again gives the answer it would
        // have had the removal committed first.
        const attached = await link(c.req.valid("param").id, assetId).catch(
          async (error: unknown) => {
            if (!isForeignKeyViolation(error)) throw error;
            await assertInProject(assets, [assetId], gatedProject(c), "Asset");
            throw error;
          }
        );
        if (!attached) {
          throw new HTTPException(409, {
            message: `Asset is already attached to this ${one}`,
          });
        }
        return respondMessage(c, "Attachment added", 201);
      }
    );
  }

  if (m.attachments) {
    const { attachments } = m;
    app.delete(
      "/:id/attachments/:assetId",
      describeRaw(
        `Take an asset off a ${one}. Only this ${one}'s attachment goes: the ` +
          "file, everything else it is attached to and any audio version " +
          "made from it stay.",
        { status: 204, description: "Asset detached" },
        400,
        404
      ),
      idParams("id", "assetId"),
      async (c) => {
        const { id, assetId } = c.req.valid("param");
        if (!(await detachAsset(attachments, id, assetId))) {
          throw new HTTPException(404, {
            message: `Asset is not attached to this ${one}`,
          });
        }
        return c.body(null, 204);
      }
    );
  }

  return app;
}

/**
 * The per-kind listings a project exposes, mounted under `/projects`. Every
 * entity that declares a listing gets both routes; the project itself has
 * none, because these are what it is the scope of.
 */
export function entityListRoutes(): Hono<AuthedEnv> {
  const app = new Hono<AuthedEnv>();

  for (const m of entityModules()) {
    if (!m.list) continue;
    const { list } = m;
    const { describe } = describer(entityTag(m));
    const one = m.label.toLowerCase();
    const pageSchema = paginatedResponseSchema(list.rowSchema);
    const summariesSchema = z.array(list.summarySchema);

    app.get(
      `/:id${m.mountPath}/paginated`,
      describe(
        `Get a page of a project's ${one}s. Filtered, sorted and ` +
          `paginated. Sort keys: ${list.sortColumns.join(", ")}.`,
        { schema: pageSchema, description: `${m.label} page fetched` },
        400
      ),
      idParam(),
      validator("query", list.querySchema),
      async (c) =>
        respond(
          c,
          pageSchema,
          await list.page(c.req.valid("param").id, c.req.valid("query"))
        )
    );

    app.get(
      `/:id${m.mountPath}/summary`,
      describe(
        `List a project's ${one} summaries. Every ${one} in the project, ` +
          "as the sidebar and pickers read it.",
        {
          schema: summariesSchema,
          description: `${m.label} summaries fetched`,
        },
        400
      ),
      idParam(),
      async (c) =>
        respond(
          c,
          summariesSchema,
          await list.summaries(c.req.valid("param").id)
        )
    );
  }

  return app;
}
