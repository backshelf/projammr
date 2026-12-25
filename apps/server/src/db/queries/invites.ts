import { INVITE_ROLES } from "@workspace/settings/groups/project-sharing";
import {
  and,
  eq,
  exists,
  getColumns,
  gt,
  gte,
  isNull,
  lte,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "../index.js";
import { DAY_MS } from "../../lib/duration.js";
import { betterAuthUrl, emailEnabled } from "../../lib/env.js";
import { ApiError } from "../../lib/http.js";
import { sendMail } from "../../lib/mail.js";
import { inviteEmail } from "../../lib/mail-templates.js";
import { users } from "../schema/auth.js";
import { rawMemberRoleEnum } from "../schema/enums.js";
import {
  invites,
  inviteSchema,
  members,
  projects,
} from "../schema/projects.js";
import { instanceValues } from "./settings.js";
import {
  type AssignableRole,
  assertMayGrant,
  invalidateMembershipCache,
  type MemberRole,
  type ProjectResolution,
  roleSatisfies,
} from "./authorization.js";
import { projectPolicy } from "./project-policy.js";

export const invitePreviewSchema = z.object({
  role: z.enum(rawMemberRoleEnum),
  projectName: z.string(),
  invitedByName: z.string().nullable(),
  email: z.string(),
  expired: z.boolean(),
  accepted: z.boolean(),
  /** The project, for a caller who is already in it; null for anyone else. */
  memberOf: z.number().int().nullable(),
});

/**
 * The public view of an invite, keyed by its token: what the acceptance page
 * needs to say what is being joined, before the invitee has signed in. It
 * carries the invited address so the page can lock sign-up and sign-in to it —
 * the invitee registers with the one the invite names. The token is still the
 * only capability: whoever holds the link is shown the address, and never
 * whether an account has it.
 */
export async function getInvitePreview(token: string, userId?: string) {
  const [row] = await db
    .select({
      role: invites.role,
      email: invites.email,
      expiresAt: invites.expiresAt,
      acceptedAt: invites.acceptedAt,
      projectName: projects.name,
      invitedByName: users.name,
      memberOf: members.projectId,
    })
    .from(invites)
    .innerJoin(projects, eq(invites.projectId, projects.id))
    .leftJoin(users, eq(invites.invitedBy, users.id))
    .leftJoin(
      members,
      and(
        eq(members.projectId, invites.projectId),
        eq(members.userId, userId ?? "")
      )
    )
    .where(eq(invites.token, token));

  if (!row) throw new HTTPException(404, { message: "Invite not found" });

  return {
    role: row.role,
    projectName: row.projectName,
    invitedByName: row.invitedByName,
    email: row.email,
    expired: row.expiresAt.getTime() < Date.now(),
    accepted: row.acceptedAt != null,
    memberOf: row.memberOf,
  };
}

/** The pool, or a transaction on it. */
type Executor = Pick<typeof db, "select">;

/**
 * Whether `email` holds an invite it could still accept: one that has not
 * expired and has not been accepted yet. Closed registration admits an invited
 * address on the strength of this — the invite someone with admin rights on a
 * project sent is the permission to hold an account here at all.
 *
 * Addresses are compared case-insensitively: an invite to `Ada@example.com` is
 * an invite to the person who registers as `ada@example.com`, since that is
 * how mail is delivered. The match is otherwise exact — no domain patterns, no
 * prefixes.
 */
export async function hasOpenInviteFor(
  email: string,
  executor: Executor = db
): Promise<boolean> {
  const [row] = await executor
    .select({ id: invites.id })
    .from(invites)
    .where(
      and(
        sql`lower(${invites.email}) = lower(${email.trim()})`,
        isNull(invites.acceptedAt),
        gt(invites.expiresAt, new Date())
      )
    )
    .limit(1);
  return row != null;
}

/**
 * Ownership is granted by an existing owner, never handed out by invite. An
 * omitted role is the project's default invite role.
 */
export const createInviteSchema = z.object({
  email: z.email(),
  role: z.enum(INVITE_ROLES).optional(),
});

export const inviteWithInviterSchema = inviteSchema.extend({
  invitedByName: z.string().nullable(),
});

const INT4_MAX = 2_147_483_647;

/** Resolver for `authorizeProject`: `/invites/:id` and `/invites/:token/*`. */
export async function projectIdForInvite(
  idOrToken: string
): Promise<ProjectResolution> {
  const isPositiveInt4 =
    /^\d+$/.test(idOrToken) &&
    Number.isSafeInteger(Number(idOrToken)) &&
    Number(idOrToken) >= 1 &&
    Number(idOrToken) <= INT4_MAX;
  const [row] = await db
    .select({ projectId: invites.projectId })
    .from(invites)
    .where(
      isPositiveInt4
        ? eq(invites.id, Number(idOrToken))
        : eq(invites.token, idOrToken)
    );
  return row ? row.projectId : null;
}

/** The project's rule on who invites, as a 403 for anyone below it. */
async function assertMayInvite(projectId: number, role: MemberRole) {
  const { sharing } = await projectPolicy(projectId);
  if (!roleSatisfies(role, sharing.whoMayInvite)) {
    throw new ApiError(403, {
      code: "forbidden",
      message: "This project does not let your role invite people",
    });
  }
  return sharing;
}

/**
 * The invites still to be answered: all of them for an admin, and for anyone
 * else the project lets invite, the ones they sent.
 */
export async function listInvites(
  projectId: number,
  reader: { id: string; role: MemberRole }
) {
  const isAdmin = roleSatisfies(reader.role, "admin");
  if (!isAdmin) await assertMayInvite(projectId, reader.role);
  return db
    .select({ ...getColumns(invites), invitedByName: users.name })
    .from(invites)
    .leftJoin(users, eq(invites.invitedBy, users.id))
    .where(
      and(
        eq(invites.projectId, projectId),
        isNull(invites.acceptedAt),
        isAdmin ? undefined : eq(invites.invitedBy, reader.id)
      )
    )
    .orderBy(invites.createdAt, invites.id);
}

/** The link an invite's own page (`/invite/:token` in the client) reads its token from. */
const inviteUrl = (token: string): string =>
  new URL(`/invite/${token}`, betterAuthUrl).href;

/**
 * Invites `email` into a project, or renews the invite it already holds: the
 * role and the expiry are set again and the link already sent keeps working.
 * `renewed` says which it was. An invite to a role above the inviter's own is
 * not theirs to change. The project says who may invite at all (403 `forbidden` below that
 * role), the role an invite grants when `role` is left out, and how long it
 * lives; the role granted is still capped at the inviter's own.
 */
export async function createInvite(
  projectId: number,
  inviter: { id: string; name: string; role: MemberRole },
  email: string,
  requestedRole?: AssignableRole
) {
  const sharing = await assertMayInvite(projectId, inviter.role);

  const role = requestedRole ?? sharing.inviteRole;
  assertMayGrant(inviter.role, role);
  const lifetimeMs = sharing.inviteDays * DAY_MS;

  const normalisedEmail = email.trim().toLowerCase();

  const existingMember = await db
    .select({ id: members.id })
    .from(members)
    .leftJoin(users, eq(members.userId, users.id))
    .where(
      and(
        eq(members.projectId, projectId),
        eq(sql`lower(${users.email})`, normalisedEmail)
      )
    );
  if (existingMember.length > 0) {
    throw new HTTPException(409, {
      message: "That person is already a member of this project",
    });
  }

  const [open] = await db
    .select({ role: invites.role })
    .from(invites)
    .where(
      and(
        eq(invites.projectId, projectId),
        eq(invites.email, normalisedEmail),
        isNull(invites.acceptedAt)
      )
    );
  if (open && !roleSatisfies(inviter.role, open.role)) {
    throw new ApiError(403, {
      code: "forbidden",
      message: `Someone has already invited them as ${open.role}`,
    });
  }

  // From this clock rather than the column's default: `receivedInvites`
  // compares it with when an account changed, which is written from here too.
  const updatedAt = new Date();
  const [invite] = await db
    .insert(invites)
    .values({
      projectId,
      invitedBy: inviter.id,
      email: normalisedEmail,
      role,
      token: randomBytes(24).toString("base64url"),
      expiresAt: new Date(Date.now() + lifetimeMs),
      updatedAt,
    })
    .onConflictDoUpdate({
      target: [invites.projectId, invites.email],
      targetWhere: isNull(invites.acceptedAt),
      set: {
        role,
        invitedBy: inviter.id,
        expiresAt: new Date(Date.now() + lifetimeMs),
        declinedAt: null,
        updatedAt,
      },
    })
    .returning();

  if (!invite) {
    throw new HTTPException(500, { message: "Failed to create invite" });
  }

  // Mail is a courtesy on top of the link, which the invites list still
  // shows and can still be copied by hand — a mail failure does not fail the
  // invite itself.
  if (emailEnabled) {
    const [project] = await db
      .select({ name: projects.name })
      .from(projects)
      .where(eq(projects.id, projectId));
    if (project) {
      const { "instance-branding.name": instanceName } = await instanceValues([
        "instance-branding.name",
      ]);
      await sendMail({
        to: invite.email,
        ...inviteEmail(
          project.name,
          inviter.name,
          role,
          inviteUrl(invite.token),
          instanceName
        ),
      });
    }
  }

  return { ...invite, renewed: open !== undefined };
}

/** Revokes an invite: any of the project's for an admin, else one's own. */
export async function deleteInvite(
  id: number,
  actor: { id: string; role: MemberRole }
) {
  const [removed] = await db
    .delete(invites)
    .where(
      and(
        eq(invites.id, id),
        roleSatisfies(actor.role, "admin")
          ? undefined
          : eq(invites.invitedBy, actor.id)
      )
    )
    .returning();
  if (!removed) throw new HTTPException(404, { message: "Invite not found" });
  return removed;
}

export const receivedInviteSchema = z.object({
  id: z.number().int(),
  projectName: z.string(),
  role: z.enum(rawMemberRoleEnum),
  invitedByName: z.string().nullable(),
  expiresAt: z.date(),
});

/**
 * The open invites a signed-in user may answer without their link. Holding the
 * link proves an invite was meant for its bearer; here the account's address
 * has to. A verified one does. On an instance that verifies none, anyone can
 * claim an address, before an invite to it as well as after. So the account
 * must already be known to whoever sent the invite, by a project both are in
 * now, and must not have changed since. Anyone else needs the link.
 */
async function receivedInvites(userId: string) {
  const invitee = alias(users, "invitee");
  const theirs = alias(members, "theirs");
  const inviters = alias(members, "inviters");
  const sharesProjectWithInviter = exists(
    db
      .select({ id: theirs.id })
      .from(theirs)
      .innerJoin(inviters, eq(inviters.projectId, theirs.projectId))
      .where(
        and(eq(theirs.userId, userId), eq(inviters.userId, invites.invitedBy))
      )
  );
  return db
    .select({
      id: invites.id,
      token: invites.token,
      projectName: projects.name,
      role: invites.role,
      invitedByName: users.name,
      expiresAt: invites.expiresAt,
    })
    .from(invites)
    .innerJoin(projects, eq(projects.id, invites.projectId))
    .innerJoin(
      invitee,
      and(
        eq(invitee.id, userId),
        sql`lower(${invitee.email}) = lower(${invites.email})`,
        or(
          eq(invitee.emailVerified, true),
          and(
            lte(invitee.updatedAt, invites.updatedAt),
            sharesProjectWithInviter
          )
        )
      )
    )
    .leftJoin(users, eq(users.id, invites.invitedBy))
    .where(
      and(
        isNull(invites.acceptedAt),
        isNull(invites.declinedAt),
        gt(invites.expiresAt, new Date()),
        notExists(
          db
            .select({ id: members.id })
            .from(members)
            .where(
              and(
                eq(members.projectId, invites.projectId),
                eq(members.userId, userId)
              )
            )
        )
      )
    )
    .orderBy(invites.createdAt, invites.id);
}

/** The invites waiting for a user. The link's token stays on the server. */
export async function listReceivedInvites(userId: string) {
  return z.array(receivedInviteSchema).parse(await receivedInvites(userId));
}

export const membershipHistorySchema = z.object({
  /** Whether the account has joined a project through an invite. */
  joinedBefore: z.boolean(),
});

/**
 * Whether an account has ever accepted an invite. A membership leaves no trace
 * once it is removed, but the invite it came from stays. One accepted before
 * the account existed was somebody else's, at the same address.
 */
export async function membershipHistory(userId: string) {
  const [accepted] = await db
    .select({ id: invites.id })
    .from(invites)
    .innerJoin(users, sql`lower(${users.email}) = lower(${invites.email})`)
    .where(and(eq(users.id, userId), gte(invites.acceptedAt, users.createdAt)))
    .limit(1);
  return { joinedBefore: accepted !== undefined };
}

async function receivedInvite(id: number, userId: string) {
  const invite = (await receivedInvites(userId)).find((row) => row.id === id);
  if (!invite) throw new HTTPException(404, { message: "Invite not found" });
  return invite;
}

export async function acceptReceivedInvite(
  id: number,
  user: { id: string; email: string }
) {
  const { token } = await receivedInvite(id, user.id);
  return acceptInvite(token, user);
}

/** Says no to an invite. Whoever sent it sees that, and can send it again. */
export async function declineReceivedInvite(id: number, userId: string) {
  await receivedInvite(id, userId);
  await db
    .update(invites)
    .set({ declinedAt: new Date(), updatedAt: sql`${invites.updatedAt}` })
    .where(and(eq(invites.id, id), isNull(invites.acceptedAt)));
}

/**
 * Redeems an invite for the signed-in user, once. The token is the capability
 * and the invite's address is the account it is for: after the state checks
 * (404, 409, 410) the user's email must equal it, ignoring case, or the answer
 * is a 403 `invite_email_mismatch` before anything is written.
 *
 * The invite row and any existing membership row are locked for the whole
 * transaction, so the checks and writes see the same state: a second
 * concurrent accept blocks, re-reads the invite as taken, and gets a 409.
 * Accepting an invite never lowers an existing member's role (preserving the
 * project's last-owner invariant even if an owner changes email to match an
 * open invite); it only inserts a missing membership or upgrades a strictly
 * lower role.
 */
export async function acceptInvite(
  token: string,
  user: { id: string; email: string }
) {
  return db
    .transaction(async (tx) => {
      const [invite] = await tx
        .select()
        .from(invites)
        .where(eq(invites.token, token))
        .for("update");

      if (!invite)
        throw new HTTPException(404, { message: "Invite not found" });
      if (invite.acceptedAt) {
        throw new HTTPException(409, { message: "Invite already accepted" });
      }
      if (invite.expiresAt.getTime() < Date.now()) {
        throw new HTTPException(410, { message: "Invite has expired" });
      }
      if (
        invite.email.trim().toLowerCase() !== user.email.trim().toLowerCase()
      ) {
        throw new ApiError(403, {
          code: "invite_email_mismatch",
          message: "This invite was sent to a different email address",
        });
      }

      const [existing] = await tx
        .select({ role: members.role })
        .from(members)
        .where(
          and(
            eq(members.projectId, invite.projectId),
            eq(members.userId, user.id)
          )
        )
        .for("update");

      if (!existing) {
        await tx
          .insert(members)
          .values({
            projectId: invite.projectId,
            userId: user.id,
            role: invite.role,
          })
          .onConflictDoNothing({
            target: [members.userId, members.projectId],
          });
      } else if (!roleSatisfies(existing.role, invite.role)) {
        await tx
          .update(members)
          .set({ role: invite.role })
          .where(
            and(
              eq(members.projectId, invite.projectId),
              eq(members.userId, user.id)
            )
          );
      }

      const [accepted] = await tx
        .update(invites)
        .set({ acceptedAt: new Date(), declinedAt: null })
        .where(eq(invites.id, invite.id))
        .returning();

      return accepted!;
    })
    .then((accepted) => {
      invalidateMembershipCache(user.id, accepted.projectId);
      return accepted;
    });
}
