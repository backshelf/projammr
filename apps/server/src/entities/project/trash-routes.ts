import { Hono } from "hono";
import { z } from "zod";
import type { AuthedEnv } from "../../auth.js";
import {
  listProjectTrash,
  PROJECT_TRASH_KINDS,
  purgeEntities,
  restoredSchema,
  restoreEntities,
  trashedEntitySchema,
  trashItemSchema,
  trashSelectionSchema,
} from "../../db/queries/trash.js";
import { describer, idParam, respond, validator } from "../../lib/http.js";
import { requireRole } from "../../middleware/authorize-project.js";
import { logRestores } from "../../routes/activity-log.js";
import { entityTag } from "../shared.js";
import { project } from "./index.js";

const { describe } = describer(entityTag(project));

const app = new Hono<AuthedEnv>();

const trashedSchema = z.array(trashedEntitySchema);
const purgedSchema = z.object({ purged: z.array(trashItemSchema) });

/** The role that may delete a track or a collection, so the one that may take it back. */
const TRASH_ROLE = "editor";

app.get(
  "/:id/trash",
  describe(
    "The tracks and collections deleted from a project that can still be restored, last deleted first. Requires editor.",
    { schema: trashedSchema, description: "What is in the project's trash" },
    400,
    403
  ),
  idParam(),
  requireRole(TRASH_ROLE),
  async (c) =>
    respond(c, trashedSchema, await listProjectTrash(c.req.valid("param").id))
);

app.post(
  "/:id/trash/restore",
  describe(
    "Take tracks and collections back out of a project's trash with everything they had. What could not come back, because it is gone or in use elsewhere, is counted in `lost`. Items not in this trash are skipped. Requires editor.",
    { schema: restoredSchema, description: "What was restored" },
    400,
    403
  ),
  idParam(),
  requireRole(TRASH_ROLE),
  validator("json", trashSelectionSchema),
  async (c) => {
    const { id } = c.req.valid("param");
    const { items } = c.req.valid("json");
    const result = await restoreEntities(id, items, c.get("user").id);
    for (const kind of PROJECT_TRASH_KINDS) {
      await logRestores(
        c,
        kind,
        id,
        result.restored.flatMap((item) => (item.kind === kind ? item.id : []))
      );
    }
    return respond(c, restoredSchema, result);
  }
);

app.delete(
  "/:id/trash",
  describe(
    "Delete tracks and collections in a project's trash for good. Their files stay in the project. Items not in this trash are skipped. Requires editor.",
    { schema: purgedSchema, description: "What was deleted for good" },
    400,
    403
  ),
  idParam(),
  requireRole(TRASH_ROLE),
  validator("json", trashSelectionSchema),
  async (c) => {
    const { items } = c.req.valid("json");
    return respond(c, purgedSchema, {
      purged: await purgeEntities(c.req.valid("param").id, items),
    });
  }
);

export default app;
