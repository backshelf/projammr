import { isAPIError } from "better-auth/api";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { deleteCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { auth, mcpServed, type AuthedEnv } from "../auth.js";
import { db } from "../db/index.js";
import { isUniqueViolation } from "../db/unique-violation.js";
import {
  deletionPlan,
  deletionPlanSchema,
} from "../db/queries/account-deletion.js";
import {
  connectedAppsSchema,
  disconnectApp,
  listConnectedApps,
} from "../db/queries/connected-apps.js";
import {
  acceptReceivedInvite,
  declineReceivedInvite,
  listReceivedInvites,
  membershipHistory,
  membershipHistorySchema,
  receivedInviteSchema,
} from "../db/queries/invites.js";
import { addPin, removePin } from "../db/queries/pins.js";
import { recordVisit } from "../db/queries/project-visits.js";
import { getSaveHeatmap, userHeatmapDaySchema } from "../db/queries/saves.js";
import {
  getProjectsForUser,
  projectsForUserSchema,
} from "../db/queries/user.js";
import {
  MAX_SEARCH_QUERY_LENGTH,
  searchResultSchema,
  searchTitlesElsewhere,
} from "../db/queries/search.js";
import { users, userSchema, type InstanceRole } from "../db/schema/auth.js";
import { pinKindSchema } from "../db/schema/pins.js";
import { epochDate } from "../db/schema/sessions.js";
import { emailEnabled } from "../lib/env.js";
import { describer, idParam, respond, validator } from "../lib/http.js";
import { isSupportedTimeZone } from "../lib/timezone.js";

const { describe, describeRaw } = describer("Account");

const app = new Hono<AuthedEnv>();

/**
 * The signed-in user as they may read themselves: their own contact details,
 * which no one else's view of them carries, and their own instance role — not
 * somebody else's business, but their own account's business. Their settings
 * are read from `/settings`.
 */
const meSchema = userSchema.pick({
  id: true,
  name: true,
  email: true,
  image: true,
  instanceRole: true,
});

/**
 * The payload both `/me` routes answer with.
 *
 * `instanceRole` comes off the session rather than a fresh `users` read, so
 * it is as old as the session cookie cache (`auth.ts`, five minutes) — the
 * same currency as the `name` and `email` beside it. That is the right
 * currency for what reads it: a client-side screen gate, and which settings
 * the client offers.
 * Authorization never reads this; `middleware/instance-admin.ts` goes to
 * `users.instance_role` on every `/admin/*` request.
 *
 * The cast is Better Auth's: an `additionalFields` entry widens to
 * `string | null | undefined` on the session user, while the column behind it
 * is `instanceRoleEnum`, so the value can only ever be one of the union's.
 */
const me = (user: AuthedEnv["Variables"]["user"]) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  image: user.image ?? null,
  instanceRole: (user.instanceRole ?? "user") as InstanceRole,
});

app.get(
  "/",
  describe("Get the signed-in user", {
    schema: meSchema,
    description: "Successfully retrieved the signed-in user",
  }),
  (c) => respond(c, meSchema, me(c.get("user")))
);

const heatmapSchema = z.array(userHeatmapDaySchema);

const heatmapQuerySchema = z.object({
  from: z.coerce.number().int(),
  to: z.coerce.number().int(),
  tz: z.string().default("UTC"),
});

app.get(
  "/heatmap",
  describe(
    "Session-save activity in the caller's projects, by day. " +
      "Every project the caller is a member of, bucketed by local calendar " +
      "day in the caller's IANA time zone. `from`/`to` are epoch " +
      "milliseconds.",
    { schema: heatmapSchema, description: "Heatmap fetched successfully" },
    400
  ),
  validator("query", heatmapQuerySchema),
  async (c) => {
    const { from, to, tz } = c.req.valid("query");
    if (!isSupportedTimeZone(tz)) {
      throw new HTTPException(400, { message: `Unknown time zone: ${tz}` });
    }

    const rows = await getSaveHeatmap(
      { kind: "user", userId: c.get("user").id },
      { from: new Date(from), to: new Date(to), tz }
    );

    return respond(c, heatmapSchema, rows);
  }
);

app.get(
  "/deletion-plan",
  describe(
    "What deleting the signed-in user's account would do: the projects that " +
      "block it because other members still share them, and the projects " +
      "that go with it because no one else is in them.",
    { schema: deletionPlanSchema, description: "Deletion plan fetched" }
  ),
  async (c) =>
    respond(c, deletionPlanSchema, await deletionPlan(c.get("user").id))
);

app.get(
  "/apps",
  describe(
    "The apps the signed-in user has let into their account through the consent page, the latest to sign in first",
    { schema: connectedAppsSchema, description: "Connected apps fetched" }
  ),
  async (c) =>
    respond(c, connectedAppsSchema, {
      enabled: mcpServed,
      apps: await listConnectedApps(c.get("user").id),
    })
);

app.delete(
  "/apps/:clientId",
  describeRaw(
    "Disconnect an app from the signed-in user's account. It is turned away from its next request on, and has to ask again to come back.",
    { status: 204, description: "Disconnected" },
    400,
    404
  ),
  validator("param", z.object({ clientId: z.string().min(1) })),
  async (c) => {
    const { clientId } = c.req.valid("param");
    if (!(await disconnectApp(c.get("user").id, clientId))) {
      throw new HTTPException(404, { message: "That app is not connected" });
    }
    return c.body(null, 204);
  }
);

app.get(
  "/projects",
  describe("Get a list of the currently logged-in user's projects", {
    schema: projectsForUserSchema,
    description: "Successfully retrieved the list of projects",
  }),
  async (c) =>
    respond(
      c,
      projectsForUserSchema,
      await getProjectsForUser(c.get("user").id)
    )
);

const receivedInvitesSchema = z.array(receivedInviteSchema);
const joinedSchema = z.object({ projectId: z.number().int() });

app.get(
  "/invites",
  describe(
    "The open invites sent to the signed-in user's address, for projects they are not in. An address nobody has verified counts only for an account that is in a project with whoever sent the invite and has not changed since.",
    { schema: receivedInvitesSchema, description: "Invites fetched" }
  ),
  async (c) =>
    respond(
      c,
      receivedInvitesSchema,
      await listReceivedInvites(c.get("user").id)
    )
);

app.get(
  "/membership-history",
  describe(
    "Whether the signed-in user has joined a project before, for an account that is in none now",
    { schema: membershipHistorySchema, description: "History fetched" }
  ),
  async (c) =>
    respond(
      c,
      membershipHistorySchema,
      await membershipHistory(c.get("user").id)
    )
);

app.post(
  "/invites/:id/accept",
  describe(
    "Accept an invite from the signed-in user's own list",
    { schema: joinedSchema, description: "The project joined" },
    400,
    404,
    409,
    410
  ),
  idParam(),
  async (c) => {
    const { projectId } = await acceptReceivedInvite(
      c.req.valid("param").id,
      c.get("user")
    );
    return respond(c, joinedSchema, { projectId });
  }
);

app.post(
  "/invites/:id/decline",
  describeRaw(
    "Decline an invite from the signed-in user's own list. Whoever sent it sees that it was declined, and may send it again.",
    { status: 204, description: "Declined" },
    400,
    404
  ),
  idParam(),
  async (c) => {
    await declineReceivedInvite(c.req.valid("param").id, c.get("user").id);
    return c.body(null, 204);
  }
);

const searchResultsSchema = z.array(searchResultSchema);

const elsewhereQuerySchema = z.object({
  q: z.string().trim().max(MAX_SEARCH_QUERY_LENGTH).default(""),
  except: z.coerce.number().int().positive().optional(),
});

app.get(
  "/search",
  describe(
    "Collections and tracks whose title holds `q`, across the signed-in user's projects, leaving out the one named by `except`",
    { schema: searchResultsSchema, description: "Matching titles" },
    400
  ),
  validator("query", elsewhereQuerySchema),
  async (c) => {
    const { q, except } = c.req.valid("query");
    const hits = q
      ? await searchTitlesElsewhere(c.get("user").id, q, except)
      : [];
    return respond(c, searchResultsSchema, hits);
  }
);

const pinParam = validator(
  "param",
  z.object({ kind: pinKindSchema, id: z.coerce.number().int().positive() })
);

app.put(
  "/pins/:kind/:id",
  describeRaw(
    "Pin a track or collection for the signed-in user alone. Any member of its project may.",
    { status: 204, description: "Pinned" },
    400,
    404
  ),
  pinParam,
  async (c) => {
    const { kind, id } = c.req.valid("param");
    await addPin(c.get("user").id, kind, id);
    return c.body(null, 204);
  }
);

app.put(
  "/visits/:projectId",
  describeRaw(
    "Note that the signed-in user has read a project's home, as `GET " +
      "/projects/{id}/today` answered it at `readAt` (epoch milliseconds). " +
      "What that read counts as new is counted from the end of their " +
      "previous visit. Any member may.",
    { status: 204, description: "Noted" },
    400,
    404
  ),
  validator(
    "param",
    z.object({ projectId: z.coerce.number().int().positive() })
  ),
  validator("json", z.object({ readAt: epochDate })),
  async (c) => {
    await recordVisit(
      c.get("user").id,
      c.req.valid("param").projectId,
      c.req.valid("json").readAt
    );
    return c.body(null, 204);
  }
);

app.delete(
  "/pins/:kind/:id",
  describeRaw(
    "Take one of the signed-in user's pins off",
    { status: 204, description: "Unpinned" },
    400
  ),
  pinParam,
  async (c) => {
    const { kind, id } = c.req.valid("param");
    await removePin(c.get("user").id, kind, id);
    return c.body(null, 204);
  }
);

const changeEmailNoMailSchema = z.object({
  newEmail: z.email(),
  currentPassword: z.string().min(1),
});

/**
 * Applies an email change on the spot, once the current password checks out.
 * Only reachable on an instance with no mail transport: with one, a change is
 * a two-party act (the account holder and whoever reads the confirmation at
 * the old address), so it goes through Better Auth's own `changeEmail` —
 * wired in `auth.ts` with `sendChangeEmailConfirmation` — instead of this
 * route, which 404s to keep the two paths from coexisting.
 */
app.patch(
  "/email",
  describe(
    "Change the signed-in user's email. Takes effect immediately, after checking the current password. Only present on an instance with no mail transport.",
    { schema: meSchema, description: "Email changed" },
    400,
    404,
    409
  ),
  validator("json", changeEmailNoMailSchema),
  async (c) => {
    if (emailEnabled) throw new HTTPException(404);

    const { newEmail, currentPassword } = c.req.valid("json");
    const user = c.get("user");
    const normalised = newEmail.trim().toLowerCase();
    if (normalised === user.email) {
      throw new HTTPException(400, { message: "That is already your email" });
    }

    try {
      await auth.api.verifyPassword({
        body: { password: currentPassword },
        headers: c.req.raw.headers,
      });
    } catch (error) {
      if (isAPIError(error)) {
        throw new HTTPException(400, {
          message: "Current password is incorrect",
        });
      }
      throw error;
    }

    let updated: typeof users.$inferSelect | undefined;
    try {
      [updated] = await db
        .update(users)
        .set({ email: normalised, emailVerified: false })
        .where(eq(users.id, user.id))
        .returning();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new HTTPException(409, {
          message: "That email is already in use",
        });
      }
      throw error;
    }

    if (!updated) throw new HTTPException(404, { message: "User not found" });

    // Drop Better Auth's session cookie cache so the next request reads the
    // updated address from Postgres instead of serving the cached copy.
    deleteCookie(c, "better-auth.session_data", { path: "/" });
    deleteCookie(c, "__Secure-better-auth.session_data", {
      path: "/",
      secure: true,
    });

    return respond(c, meSchema, me(updated));
  }
);

export default app;
