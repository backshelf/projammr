import { Hono } from "hono";
import { z } from "zod";
import type { AuthedEnv } from "../../auth.js";
import {
  movedRowSchema,
  moveEntitySchema,
  moveSessionToProject,
} from "../../db/queries/move.js";
import { savesQuerySchema } from "../../db/queries/pagination.js";
import { getSessionSaves, sessionSaveSchema } from "../../db/queries/saves.js";
import { sessionSchema } from "../../db/schema/sessions.js";
import { describer, idParam, respond, validator } from "../../lib/http.js";
import { gatedProject } from "../../middleware/authorize-project.js";
import { moveRateLimit } from "../../middleware/rate-limit.js";
import { logCreate, logDelete, logUpdate } from "../../routes/activity-log.js";
import { entityTag } from "../shared.js";
import {
  assignSession,
  assignSessionResultSchema,
  assignSessionSchema,
  unassignSession,
  unassignSessionResultSchema,
  unassignSessionSchema,
} from "./assign.js";
import { session } from "./index.js";
import { SESSION_ACTIVITY_IGNORED_FIELDS } from "./queries.js";

const { describe } = describer(entityTag(session));

const app = new Hono<AuthedEnv>();

const movedSessionSchema = movedRowSchema(sessionSchema);

const sessionSavesSchema = z.array(sessionSaveSchema);

app.on("POST", "/:id/move", moveRateLimit);

app.post(
  "/:id/move",
  describe(
    "Move a session into another project. Its exclusive attachments go " +
      "with it and its track link is cleared, since the track stays " +
      "behind. A session has no custom fields, so `droppedFields` is " +
      "empty. A priority level the target's scale has no level of that " +
      "name for becomes the target's default, listed in " +
      "`priorityFallbacks`. The caller must be an editor in both projects.",
    { schema: movedSessionSchema, description: "Session moved" },
    400,
    404
  ),
  idParam(),
  validator("json", moveEntitySchema),
  async (c) =>
    respond(
      c,
      movedSessionSchema,
      await moveSessionToProject(
        c.req.valid("param").id,
        c.req.valid("json").projectId,
        c.get("user").id
      )
    )
);

app.get(
  "/:id/saves",
  describe(
    "A session's save history, newest first.",
    { schema: sessionSavesSchema, description: "Saves fetched" },
    400,
    404
  ),
  idParam(),
  validator("query", savesQuerySchema),
  async (c) =>
    respond(
      c,
      sessionSavesSchema,
      await getSessionSaves(c.req.valid("param").id, c.req.valid("query").limit)
    )
);

app.post(
  "/:id/assign",
  describe(
    "Atomically assign a session to a track in the same project. Pass " +
      "`{ trackId }` to link to an existing track — the server promotes the " +
      "session to `main: true` only when it is the first set on that track, " +
      "never clobbering an existing main. Pass `{ createTrack }` to create a " +
      "new track with the project's defaults and link the session as its main " +
      "set in a single transaction.",
    { schema: assignSessionResultSchema, description: "Session assigned" },
    400,
    403,
    404
  ),
  idParam(),
  validator("json", assignSessionSchema),
  async (c) => {
    const result = await assignSession(
      c.req.valid("param").id,
      gatedProject(c),
      c.req.valid("json")
    );
    if (result.createdTrack) {
      await logCreate(c, "track", result.track.projectId, result.track.id);
    }
    await logUpdate(
      c,
      "session",
      result.session.id,
      result.session.projectId,
      result.before,
      result.session,
      SESSION_ACTIVITY_IGNORED_FIELDS
    );
    return respond(c, assignSessionResultSchema, {
      session: result.session,
      track: result.track,
      createdTrack: result.createdTrack,
    });
  }
);

app.post(
  "/:id/unassign",
  describe(
    "Unlink a session from its track (`trackId: null`, `main: false`). When " +
      "`revertCreatedTrackId` is passed for undoing a freshly created track, " +
      "that track is removed in the same transaction only if the session was " +
      "linked to it and the track is still untouched (no edits, other " +
      "sessions, audio versions, notes, comments, attachments, collections, " +
      "relations, custom fields, sharelinks, or added labels); otherwise the " +
      "track is preserved and `trackRemoved` is `false`.",
    { schema: unassignSessionResultSchema, description: "Session unassigned" },
    400,
    403,
    404
  ),
  idParam(),
  validator("json", unassignSessionSchema),
  async (c) => {
    const projectId = gatedProject(c);
    const result = await unassignSession(
      c.req.valid("param").id,
      projectId,
      c.req.valid("json")
    );
    await logUpdate(
      c,
      "session",
      result.session.id,
      result.session.projectId,
      result.before,
      result.session,
      SESSION_ACTIVITY_IGNORED_FIELDS
    );
    if (result.trackRemoved && result.removedTrackId != null) {
      await logDelete(c, "track", projectId, result.removedTrackId);
    }
    return respond(c, unassignSessionResultSchema, {
      session: result.session,
      trackRemoved: result.trackRemoved,
    });
  }
);

export default app;
