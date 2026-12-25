import { type Context, Hono } from "hono";
import { z } from "zod";
import type { AuthedEnv } from "../../auth.js";
import {
  createLabel,
  deleteLabel,
  getLabelsWithUsage,
  newLabelSchema,
  updateLabel,
  updateLabelSchema,
} from "../../db/queries/labels.js";
import {
  createPriorityLevel,
  deletePriorityLevel,
  deletePriorityLevelQuerySchema,
  getPriorityLevels,
  levelCountsSchema,
  newPriorityLevelSchema,
  priorityOrderSchema,
  reorderPriorityLevels,
  scaleEntrySchema,
  updatePriorityLevel,
  updatePriorityLevelSchema,
} from "../../db/queries/priority-levels.js";
import {
  feedbackPageSchema,
  feedbackQuerySchema,
  feedbackSummarySchema,
  getFeedback,
  getFeedbackSummary,
  markCommentsRead,
  markReadSchema,
} from "../../db/queries/feedback.js";
import { getPins } from "../../db/queries/pins.js";
import {
  createSavedView,
  deleteSavedView,
  editSavedViewSchema,
  getSavedViews,
  newSavedViewSchema,
  savedViewKindSchema,
  savedViewSchema,
  savedViewWithOwnerSchema,
  updateSavedView,
} from "../../db/queries/saved-views.js";
import {
  getStatusesInProject,
  reorderStatuses,
  statusOrderSchema,
} from "../../db/queries/statuses.js";
import {
  createRelationType,
  deleteRelationType,
  getRelationTypes,
  relationTypeEntrySchema,
  relationTypeNameSchema,
  relationTypeOrderSchema,
  renameRelationType,
  reorderRelationTypes,
} from "../../db/queries/track-relation-types.js";
import { labelSchema } from "../../db/schema/labels.js";
import { pinSchema } from "../../db/schema/pins.js";
import { scaleLevelSchema } from "../../db/schema/priority-levels.js";
import { statusSchema } from "../../db/schema/statuses.js";
import { rankedRelationTypeSchema } from "../../db/schema/track-relation-types.js";
import {
  describer,
  idParam,
  idParams,
  respond,
  validator,
} from "../../lib/http.js";
import { gatedRole } from "../../middleware/authorize-project.js";
import customFieldRoutes from "../../routes/custom-fields.js";
import { entityTag } from "../shared.js";
import { project } from "./index.js";

const { describe, describeRaw } = describer(entityTag(project));

const app = new Hono<AuthedEnv>();

const statusesSchema = z.array(statusSchema);
const labelsSchema = z.array(labelSchema.extend({ counts: levelCountsSchema }));
const scaleEntriesSchema = z.array(scaleEntrySchema);
const relationTypeEntriesSchema = z.array(relationTypeEntrySchema);
const pinsSchema = z.array(pinSchema);
const savedViewsSchema = z.array(savedViewWithOwnerSchema);

/** The caller a saved-view query acts for: whose views, at what rank. */
function savedViewActor(c: Context<AuthedEnv>) {
  return { id: c.get("user").id, role: gatedRole(c) };
}

app.get(
  "/:id/statuses",
  describe(
    "Get statuses in a project",
    { schema: statusesSchema, description: "Statuses fetched successfully" },
    400
  ),
  idParam(),
  async (c) =>
    respond(
      c,
      statusesSchema,
      await getStatusesInProject(c.req.valid("param").id)
    )
);

app.put(
  "/:id/statuses/order",
  describe(
    "Put a project's statuses in order. `ids` names every one of them " +
      "exactly once, first to last.",
    { schema: statusesSchema, description: "Statuses reordered" },
    400
  ),
  idParam(),
  validator("json", statusOrderSchema),
  async (c) =>
    respond(
      c,
      statusesSchema,
      await reorderStatuses(c.req.valid("param").id, c.req.valid("json").ids)
    )
);

app.get(
  "/:id/labels",
  describe(
    "Get the label vocabulary for a project, each label with how many " +
      "tracks, collections and sessions carry it",
    { schema: labelsSchema, description: "Labels fetched successfully" },
    400
  ),
  idParam(),
  async (c) =>
    respond(c, labelsSchema, await getLabelsWithUsage(c.req.valid("param").id))
);

app.post(
  "/:id/labels",
  describe(
    "Create a label in a project. A name the project already has is a 409.",
    { status: 201, schema: labelSchema, description: "Label created" },
    400,
    409
  ),
  idParam(),
  validator("json", newLabelSchema),
  async (c) =>
    respond(
      c,
      labelSchema,
      await createLabel(
        c.req.valid("param").id,
        c.req.valid("json"),
        c.get("user").id
      ),
      201
    )
);

app.patch(
  "/:id/labels/:labelId",
  describe(
    "Rename and/or recolour a label in a project",
    { schema: labelSchema, description: "Label updated" },
    400,
    404,
    409
  ),
  idParams("id", "labelId"),
  validator("json", updateLabelSchema),
  async (c) => {
    const { id, labelId } = c.req.valid("param");
    return respond(
      c,
      labelSchema,
      await updateLabel(id, labelId, c.req.valid("json"), c.get("user").id)
    );
  }
);

app.delete(
  "/:id/labels/:labelId",
  describeRaw(
    "Delete a label from a project. Its links to entities are removed too.",
    { status: 204, description: "Label deleted" },
    400,
    404
  ),
  idParams("id", "labelId"),
  async (c) => {
    const { id, labelId } = c.req.valid("param");
    await deleteLabel(id, labelId, c.get("user").id);
    return c.body(null, 204);
  }
);

app.get(
  "/:id/priorities",
  describe(
    "Get a project's priority scale, bottom level first. Each level carries " +
      "how many tracks, collections and sessions hold it.",
    {
      schema: scaleEntriesSchema,
      description: "Priority levels fetched successfully",
    },
    400
  ),
  idParam(),
  async (c) =>
    respond(
      c,
      scaleEntriesSchema,
      await getPriorityLevels(c.req.valid("param").id)
    )
);

app.post(
  "/:id/priorities",
  describe(
    "Add a priority level at the top of a project's scale. A name the " +
      "scale already has is a 409.",
    {
      status: 201,
      schema: scaleLevelSchema,
      description: "Priority level created",
    },
    400,
    409
  ),
  idParam(),
  validator("json", newPriorityLevelSchema),
  async (c) =>
    respond(
      c,
      scaleLevelSchema,
      await createPriorityLevel(
        c.req.valid("param").id,
        c.req.valid("json"),
        c.get("user").id
      ),
      201
    )
);

app.put(
  "/:id/priorities/order",
  describe(
    "Reorder a project's priority scale. `ids` names every level of the " +
      "project exactly once, bottom level first.",
    { schema: scaleEntriesSchema, description: "Priority scale reordered" },
    400
  ),
  idParam(),
  validator("json", priorityOrderSchema),
  async (c) =>
    respond(
      c,
      scaleEntriesSchema,
      await reorderPriorityLevels(
        c.req.valid("param").id,
        c.req.valid("json").ids
      )
    )
);

app.patch(
  "/:id/priorities/:levelId",
  describe(
    "Update a priority level. Rename or recolour it, or make it the " +
      "project's default: `isDefault: true` moves the flag off the old " +
      "default. A name the scale already has is a 409.",
    { schema: scaleLevelSchema, description: "Priority level updated" },
    400,
    404,
    409
  ),
  idParams("id", "levelId"),
  validator("json", updatePriorityLevelSchema),
  async (c) => {
    const { id, levelId } = c.req.valid("param");
    return respond(
      c,
      scaleLevelSchema,
      await updatePriorityLevel(
        id,
        levelId,
        c.req.valid("json"),
        c.get("user").id
      )
    );
  }
);

app.delete(
  "/:id/priorities/:levelId",
  describeRaw(
    "Delete a priority level. Its tracks, collections and sessions move to " +
      "the level `replaceWith` names, in the same transaction. The default " +
      "level cannot be deleted, and the replacement must be another level of " +
      "the same project; either is a 400.",
    { status: 204, description: "Priority level deleted" },
    400,
    404
  ),
  idParams("id", "levelId"),
  validator("query", deletePriorityLevelQuerySchema),
  async (c) => {
    const { id, levelId } = c.req.valid("param");
    await deletePriorityLevel(
      id,
      levelId,
      c.req.valid("query").replaceWith,
      c.get("user").id
    );
    return c.body(null, 204);
  }
);

app.get(
  "/:id/relation-types",
  describe(
    "Get a project's relation types in list order. Each type carries how " +
      "many track relations use it (`inUse`).",
    {
      schema: relationTypeEntriesSchema,
      description: "Relation types fetched successfully",
    },
    400
  ),
  idParam(),
  async (c) =>
    respond(
      c,
      relationTypeEntriesSchema,
      await getRelationTypes(c.req.valid("param").id)
    )
);

app.post(
  "/:id/relation-types",
  describe(
    "Add a relation type at the end of a project's list. A name the list " +
      "already has is a 409.",
    {
      status: 201,
      schema: rankedRelationTypeSchema,
      description: "Relation type created",
    },
    400,
    409
  ),
  idParam(),
  validator("json", relationTypeNameSchema),
  async (c) =>
    respond(
      c,
      rankedRelationTypeSchema,
      await createRelationType(
        c.req.valid("param").id,
        c.req.valid("json"),
        c.get("user").id
      ),
      201
    )
);

app.put(
  "/:id/relation-types/order",
  describe(
    "Reorder a project's relation types. `ids` names every type of the " +
      "project exactly once, first type first.",
    {
      schema: relationTypeEntriesSchema,
      description: "Relation types reordered",
    },
    400
  ),
  idParam(),
  validator("json", relationTypeOrderSchema),
  async (c) =>
    respond(
      c,
      relationTypeEntriesSchema,
      await reorderRelationTypes(
        c.req.valid("param").id,
        c.req.valid("json").ids
      )
    )
);

app.patch(
  "/:id/relation-types/:typeId",
  describe(
    "Rename a relation type. A name another type of the list has is a 409.",
    { schema: rankedRelationTypeSchema, description: "Relation type renamed" },
    400,
    404,
    409
  ),
  idParams("id", "typeId"),
  validator("json", relationTypeNameSchema),
  async (c) => {
    const { id, typeId } = c.req.valid("param");
    return respond(
      c,
      rankedRelationTypeSchema,
      await renameRelationType(
        id,
        typeId,
        c.req.valid("json"),
        c.get("user").id
      )
    );
  }
);

app.delete(
  "/:id/relation-types/:typeId",
  describeRaw(
    "Delete a relation type no track relation uses. While any does, the " +
      "delete is a 409 with code `relation_type_in_use` and how many in " +
      "`details.inUse`.",
    { status: 204, description: "Relation type deleted" },
    400,
    404,
    409
  ),
  idParams("id", "typeId"),
  async (c) => {
    const { id, typeId } = c.req.valid("param");
    await deleteRelationType(id, typeId, c.get("user").id);
    return c.body(null, 204);
  }
);

app.get(
  "/:id/saved-views",
  describe(
    "List a project's saved table views. The caller's own and every shared one, optionally filtered to one kind.",
    { schema: savedViewsSchema, description: "Saved views fetched" },
    400
  ),
  idParam(),
  validator("query", z.object({ kind: savedViewKindSchema.optional() })),
  async (c) =>
    respond(
      c,
      savedViewsSchema,
      await getSavedViews(
        c.req.valid("param").id,
        savedViewActor(c),
        c.req.valid("query").kind
      )
    )
);

app.post(
  "/:id/saved-views",
  describe(
    "Save a table view. Creates a private view owned by the caller, or overwrites the caller's own view with the same name and kind.",
    { status: 201, schema: savedViewSchema, description: "Saved view created" },
    400
  ),
  idParam(),
  validator("json", newSavedViewSchema),
  async (c) =>
    respond(
      c,
      savedViewSchema,
      await createSavedView(
        c.req.valid("param").id,
        savedViewActor(c),
        c.req.valid("json")
      ),
      201
    )
);

app.patch(
  "/:id/saved-views/:viewId",
  describe(
    "Update a saved table view. Requires its owner, or admin; only the owner may change `shared`.",
    { schema: savedViewSchema, description: "Saved view updated" },
    400,
    403,
    404
  ),
  idParams("id", "viewId"),
  validator("json", editSavedViewSchema),
  async (c) => {
    const { id, viewId } = c.req.valid("param");
    return respond(
      c,
      savedViewSchema,
      await updateSavedView(id, viewId, savedViewActor(c), c.req.valid("json"))
    );
  }
);

app.delete(
  "/:id/saved-views/:viewId",
  describeRaw(
    "Delete a saved table view. Requires its owner, or admin.",
    { status: 204, description: "Saved view deleted" },
    400,
    404
  ),
  idParams("id", "viewId"),
  async (c) => {
    const { id, viewId } = c.req.valid("param");
    await deleteSavedView(id, viewId, savedViewActor(c));
    return c.body(null, 204);
  }
);

app.get(
  "/:id/pins",
  describe(
    "The project's tracks and collections the caller has pinned, oldest pin first",
    { schema: pinsSchema, description: "Pins fetched" },
    400
  ),
  idParam(),
  async (c) =>
    respond(
      c,
      pinsSchema,
      await getPins(c.get("user").id, c.req.valid("param").id)
    )
);

app.get(
  "/:id/feedback",
  describe(
    "The project's comment threads that are waiting on someone, those about " +
      "the same thing together. Leaves out anything archived.",
    { schema: feedbackPageSchema, description: "Feedback fetched" },
    400
  ),
  idParam(),
  validator("query", feedbackQuerySchema),
  async (c) =>
    respond(
      c,
      feedbackPageSchema,
      await getFeedback(
        c.req.valid("param").id,
        c.get("user").id,
        c.req.valid("query")
      )
    )
);

app.get(
  "/:id/feedback/summary",
  describe(
    "How many comment threads are open in the project, and how many comments " +
      "the caller has not read, and where. Leaves out anything archived.",
    { schema: feedbackSummarySchema, description: "Summary fetched" },
    400
  ),
  idParam(),
  async (c) =>
    respond(
      c,
      feedbackSummarySchema,
      await getFeedbackSummary(c.req.valid("param").id, c.get("user").id)
    )
);

app.post(
  "/:id/feedback/read",
  describeRaw(
    "Mark comments as read by the caller: the ones named, or every one up to " +
      "a comment. Ids outside the project are passed over.",
    { status: 204, description: "Marked as read" },
    400
  ),
  idParam(),
  validator("json", markReadSchema),
  async (c) => {
    await markCommentsRead(
      c.req.valid("param").id,
      c.get("user").id,
      c.req.valid("json")
    );
    return c.body(null, 204);
  }
);

app.route("/", customFieldRoutes);

export default app;
