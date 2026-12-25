import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  withFieldValues,
  withFieldWrites,
} from "../../db/queries/custom-fields.js";
import { moveCollectionToProject } from "../../db/queries/move.js";
import { collectionImagePathSql } from "../../db/queries/artwork.js";
import { assertStatusUsable } from "../../db/queries/authorization.js";
import {
  assertLevelsInProject,
  type DefaultableLevel,
} from "../../db/queries/priority-levels.js";
import { trashEntities, trashEntity } from "../../db/queries/trash.js";
import { collectionAttachments } from "../../db/schema/attachments.js";
import {
  collections,
  collectionSchema,
  editCollectionSchema,
  type NewCollection,
  newCollectionSchema,
} from "../../db/schema/collections.js";
import { defineEntity, defineList, projectIdOfScopedRow } from "../shared.js";
import type { AttachmentJoin } from "../types.js";
import { collectionFilterSchema } from "./filters.js";
import {
  bulkUpdateCollections,
  collectionDetailSchema,
  collectionGroupColumns,
  collectionQuerySchema,
  collectionSortColumns,
  collectionSummarySchema,
  createCollection,
  duplicateCollection,
  getCollection,
  getCollectionRow,
  getCollectionsPage,
  getCollectionSummaries,
  listCollectionSchema,
  selectCollectionIds,
  setCollectionsArchived,
  updateCollection,
  updateCollectionStatus,
} from "./queries.js";

const attachments: AttachmentJoin = {
  table: collectionAttachments,
  entityColumn: collectionAttachments.collectionId,
  assetColumn: collectionAttachments.assetId,
  link: async (collectionId, assetId) => {
    const [row] = await db
      .insert(collectionAttachments)
      .values({ collectionId, assetId })
      .onConflictDoNothing()
      .returning();
    return row;
  },
};

export const collection = defineEntity({
  kind: "collection",
  mountPath: "/collections",
  label: "Collection",
  table: collections,
  projectColumn: collections.projectId,
  nameColumn: collections.title,
  image: {
    set: async (id, assetPath) => {
      const [row] = await db
        .update(collections)
        .set({ image: assetPath })
        .where(eq(collections.id, id))
        .returning({ id: collections.id });
      return row != null;
    },
  },
  labels: "collection",
  customFields: "collection",
  status: {
    set: (id, statusId) => updateCollectionStatus(id, { statusId }),
  },
  priorityLevel: true,
  move: moveCollectionToProject,
  archive: { set: setCollectionsArchived },
  duplicate: duplicateCollection,
  attachments,
  commentSearchImagePath: collectionImagePathSql(
    collections.image,
    collections.projectId
  ),
  schemas: {
    row: withFieldValues(collectionSchema).partial({ fields: true }),
    detail: collectionDetailSchema,
    create: withFieldWrites(newCollectionSchema),
    edit: withFieldWrites(editCollectionSchema.partial()),
  },
  load: getCollection,
  row: getCollectionRow,
  create: (data: DefaultableLevel<NewCollection>, _actor, tx) =>
    createCollection(data, tx),
  update: (id, patch: Partial<NewCollection>, tx) =>
    updateCollection(id, patch, tx),
  remove: async (id, actorId) =>
    trashEntity("collection", await getCollectionRow(id), actorId),
  projectIdOfRow: projectIdOfScopedRow,
  assertWritable: async (body, projectId) => {
    await assertStatusUsable(body.statusId, projectId);
    await assertLevelsInProject([body.priorityId], projectId);
  },
  list: defineList({
    querySchema: collectionQuerySchema,
    filterParams: Object.keys(collectionFilterSchema.shape),
    sortColumns: Object.keys(collectionSortColumns),
    groupColumns: collectionGroupColumns,
    rowSchema: listCollectionSchema,
    summarySchema: collectionSummarySchema,
    patchSchema: withFieldWrites(editCollectionSchema.partial()),
    page: getCollectionsPage,
    summaries: getCollectionSummaries,
    bulkUpdate: (
      projectId,
      selection,
      patch: Partial<NewCollection>,
      actorId,
      held
    ) => bulkUpdateCollections(projectId, selection, patch, actorId, held),
    bulkDelete: async (projectId, selection, actorId) =>
      trashEntities(
        "collection",
        projectId,
        await selectCollectionIds(projectId, selection),
        actorId
      ),
    selectIds: selectCollectionIds,
  }),
});
