import { Hono } from "hono";
import { z } from "zod";
import type { AuthType } from "../auth.js";
import {
  convertSharelink,
  convertSharelinkSchema,
  createSharelink,
  deleteSharelink,
  editSharelinkSchema,
  getShareOptions,
  listSharelinks,
  managedSharelinkSchema,
  newShareRequestSchema,
  shareOptionsSchema,
  updateSharelink,
  updateSharelinkTracks,
  updateSharelinkTracksSchema,
} from "../db/queries/sharelinks.js";
import { SHARELINK_ENTITIES } from "../db/schema/sharelinks.js";
import { describer, idValue, respond, validator } from "../lib/http.js";
import { authenticated } from "../middleware/authenticated.js";

const { describe, describeRaw } = describer("Share links");

/**
 * A share's management surface — the link itself: listing, building, editing
 * and deleting one. Everything a project member does, never a guest.
 * `routes/share-guest.ts` holds the token-gated reads, `/stream`, and the
 * comment routes: a comment's own gate is the token plus authorship
 * (`assertShareComment`, `updateComment`/`deleteComment`'s author check),
 * never project membership, so posting, editing and deleting one all belong
 * there even though a guest wrote it. Every route here stays behind
 * `authenticated`, per-route as before the split; the per-route
 * `assertMayManageSharelink` checks the query layer runs are unchanged.
 * Mounted in `app.ts` **ahead of** `share-guest`'s `/:token` catch-all, so a
 * static path here (`/options`) is never read as a token.
 */
const app = new Hono<{ Variables: AuthType }>();

/** Names the entity whose share links (or shareable versions) are being read. */
const entityQuery = z.object({
  entityType: z.enum(SHARELINK_ENTITIES),
  entityId: idValue,
});

const sharelinkListSchema = z.array(managedSharelinkSchema);

app.get(
  "/",
  authenticated,
  describe(
    "List every share link on a track or collection, turned off and expired ones included. A track's list also has the working links of the collections it is shared through.",
    { schema: sharelinkListSchema },
    400,
    403,
    404
  ),
  validator("query", entityQuery),
  async (c) => {
    const { entityType, entityId } = c.req.valid("query");
    return respond(
      c,
      sharelinkListSchema,
      await listSharelinks(entityType, entityId, c.get("user")!.id)
    );
  }
);

app.get(
  "/options",
  authenticated,
  describe(
    "What a new link can say and play. Whose music guests will read it as, and the tracks and versions a snapshot of this entity can be built from.",
    { schema: shareOptionsSchema },
    400,
    403,
    404
  ),
  validator("query", entityQuery),
  async (c) => {
    const { entityType, entityId } = c.req.valid("query");
    return respond(
      c,
      shareOptionsSchema,
      await getShareOptions(entityType, entityId, c.get("user")!.id)
    );
  }
);

app.post(
  "/snapshot",
  authenticated,
  describe(
    "Share a track or collection as a frozen snapshot",
    { schema: managedSharelinkSchema, status: 201 },
    400,
    403,
    404,
    409
  ),
  validator("json", newShareRequestSchema),
  async (c) =>
    respond(
      c,
      managedSharelinkSchema,
      await createSharelink("snapshot", c.req.valid("json"), c.get("user")!.id),
      201
    )
);

app.post(
  "/connected",
  authenticated,
  describe(
    "Share a track or collection as a connected link. It always reads the entity's current state.",
    { schema: managedSharelinkSchema, status: 201 },
    400,
    403,
    404
  ),
  validator("json", newShareRequestSchema),
  async (c) =>
    respond(
      c,
      managedSharelinkSchema,
      await createSharelink(
        "connected",
        c.req.valid("json"),
        c.get("user")!.id
      ),
      201
    )
);

app.patch(
  "/:token",
  authenticated,
  describe(
    "Update a share link, or turn it off and back on (`enabled`). A new password, or none, locks out everyone who unlocked the link before.",
    { schema: managedSharelinkSchema },
    400,
    403,
    404
  ),
  validator("json", editSharelinkSchema.partial()),
  async (c) =>
    respond(
      c,
      managedSharelinkSchema,
      await updateSharelink(
        c.req.param("token"),
        c.get("user")!.id,
        c.req.valid("json")
      )
    )
);

app.patch(
  "/:token/tracks",
  authenticated,
  describe(
    "Refresh a snapshot share's tracks. Rebuilds its frozen track list from the live entity.",
    { schema: managedSharelinkSchema },
    400,
    403,
    404,
    409
  ),
  validator("json", updateSharelinkTracksSchema),
  async (c) =>
    respond(
      c,
      managedSharelinkSchema,
      await updateSharelinkTracks(
        c.req.param("token"),
        c.get("user")!.id,
        c.req.valid("json")
      )
    )
);

app.post(
  "/:token/convert",
  authenticated,
  describe(
    "Convert a share link between snapshot and connected",
    { schema: managedSharelinkSchema },
    400,
    403,
    404,
    409
  ),
  validator("json", convertSharelinkSchema),
  async (c) =>
    respond(
      c,
      managedSharelinkSchema,
      await convertSharelink(
        c.req.param("token"),
        c.get("user")!.id,
        c.req.valid("json")
      )
    )
);

app.delete(
  "/:token",
  authenticated,
  describeRaw(
    "Delete a share link for good. Its address can never work again; the comments written through it stay. Turning one off instead is a `PATCH` with `enabled: false`.",
    { status: 204, description: "Share link deleted" },
    403,
    404
  ),
  async (c) => {
    await deleteSharelink(c.req.param("token"), c.get("user")!.id);
    return c.body(null, 204);
  }
);

export default app;
