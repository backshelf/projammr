import { Hono } from "hono";
import { z } from "zod";
import type { AuthedEnv } from "../../auth.js";
import { recordActivity } from "../../db/queries/activity.js";
import {
  changeMembership,
  getProjectMembers,
  projectMemberSchema,
  projectMemberWithEmailSchema,
  roleSatisfies,
  transferOwnership,
  updateMemberRoleSchema,
} from "../../db/queries/authorization.js";
import {
  createInvite,
  createInviteSchema,
  inviteWithInviterSchema,
  listInvites,
} from "../../db/queries/invites.js";
import {
  listProjectSharelinks,
  managedSharelinkSchema,
} from "../../db/queries/sharelinks.js";
import {
  describer,
  idParam,
  idValue,
  params,
  respond,
  validator,
} from "../../lib/http.js";
import { gatedRole, requireRole } from "../../middleware/authorize-project.js";
import { entityTag } from "../shared.js";
import { project } from "./index.js";

const { describe, describeRaw } = describer(entityTag(project));

const app = new Hono<AuthedEnv>();

const membersSchema = z.array(projectMemberWithEmailSchema);
const memberResultSchema = projectMemberSchema.partial();
const invitesSchema = z.array(inviteWithInviterSchema);
const inviteResultSchema = inviteWithInviterSchema
  .extend({
    /** The address already had an open invite, whose link still works. */
    renewed: z.boolean(),
  })
  .partial();
const sharelinksSchema = z.array(managedSharelinkSchema);

/** A member is keyed by the better-auth user id, which is not an integer. */
const memberParams = params({ id: idValue, userId: z.string().min(1) });
const transferOwnershipSchema = z.object({ userId: z.string().min(1) });

app.get(
  "/:id/members",
  describe(
    "List a project's members with their user details. Email addresses are included for admins.",
    { schema: membersSchema, description: "Members fetched successfully" },
    400
  ),
  idParam(),
  async (c) =>
    respond(
      c,
      membersSchema,
      await getProjectMembers(c.req.valid("param").id, {
        withEmail: roleSatisfies(gatedRole(c), "admin"),
      })
    )
);

app.patch(
  "/:id/members/:userId",
  describe(
    "Change a member's role. Requires admin, and a role no higher than the caller's own; owner is granted only by transfer.",
    { schema: memberResultSchema, description: "Role updated successfully" },
    400,
    403,
    404,
    409
  ),
  memberParams,
  requireRole("admin"),
  validator("json", updateMemberRoleSchema),
  async (c) => {
    const { id, userId } = c.req.valid("param");
    const { role } = c.req.valid("json");
    return respond(
      c,
      memberResultSchema,
      await changeMembership(id, c.get("user").id, userId, {
        kind: "role",
        role,
      })
    );
  }
);

app.delete(
  "/:id/members/:userId",
  describeRaw(
    "Remove a member from a project. Requires admin, and the member must not outrank the caller.",
    { status: 204, description: "Member removed" },
    400,
    403,
    404,
    409
  ),
  memberParams,
  requireRole("admin"),
  async (c) => {
    const { id, userId } = c.req.valid("param");
    await changeMembership(id, c.get("user").id, userId, { kind: "remove" });
    return c.body(null, 204);
  }
);

app.post(
  "/:id/leave",
  describe(
    "Leave a project. Any member may leave their own membership; the last owner must hand ownership on first.",
    { schema: memberResultSchema, description: "Membership ended" },
    400,
    404,
    409
  ),
  idParam(),
  async (c) => {
    const { id } = c.req.valid("param");
    // Actor and target are the same person, so the rank rule passes for any
    // role while the last-owner check still holds.
    const userId = c.get("user").id;
    return respond(
      c,
      memberResultSchema,
      await changeMembership(id, userId, userId, { kind: "remove" })
    );
  }
);

app.post(
  "/:id/transfer-ownership",
  describe(
    "Transfer project ownership to another member. Requires owner; the caller becomes admin and the target becomes owner.",
    { schema: memberResultSchema, description: "Ownership transferred" },
    400,
    403,
    404
  ),
  idParam(),
  requireRole("owner"),
  validator("json", transferOwnershipSchema),
  async (c) => {
    const { id } = c.req.valid("param");
    const { userId: toUserId } = c.req.valid("json");
    const fromUserId = c.get("user").id;
    const previous = await transferOwnership(id, fromUserId, toUserId);
    await recordActivity({
      projectId: id,
      entityType: "project",
      entityId: id,
      userId: fromUserId,
      action: "updated",
      before: { owner: fromUserId },
      after: { owner: toUserId },
    });
    return respond(c, memberResultSchema, previous);
  }
);

app.get(
  "/:id/invites",
  describe(
    "List a project's pending invites, expired and declined ones included. An admin sees all of them; anyone else the project lets invite sees the ones they sent.",
    { schema: invitesSchema, description: "Invites fetched successfully" },
    400,
    403
  ),
  idParam(),
  async (c) =>
    respond(
      c,
      invitesSchema,
      await listInvites(c.req.valid("param").id, {
        id: c.get("user").id,
        role: gatedRole(c),
      })
    )
);

app.post(
  "/:id/invites",
  describe(
    "Invite someone to a project by email, or renew the open invite they already have, whose link keeps working (`renewed`). Requires the role the project lets invite (admin unless it says otherwise; 403 `forbidden` below it), and a role no higher than the caller's own. An omitted role is the project's default invite role.",
    { status: 201, schema: inviteResultSchema, description: "Invite created" },
    400,
    403,
    409
  ),
  idParam(),
  validator("json", createInviteSchema),
  async (c) => {
    const { email, role } = c.req.valid("json");
    return respond(
      c,
      inviteResultSchema,
      await createInvite(
        c.req.valid("param").id,
        { id: c.get("user").id, name: c.get("user").name, role: gatedRole(c) },
        email,
        role
      ),
      201
    );
  }
);

app.get(
  "/:id/sharelinks",
  describe(
    "List every share link in a project, whichever track or collection it is on, turned off and expired ones included. Requires editor.",
    { schema: sharelinksSchema, description: "Share links fetched" },
    400,
    403
  ),
  idParam(),
  requireRole("editor"),
  async (c) =>
    respond(
      c,
      sharelinksSchema,
      await listProjectSharelinks(c.req.valid("param").id)
    )
);

export default app;
