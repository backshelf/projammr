import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "bun:test";
import { db } from "../db/index.js";
import { withProjectPolicyForTest } from "../db/queries/project-policy.js";
import { users } from "../db/schema/auth.js";
import { invites, members, projects } from "../db/schema/projects.js";
import { setupSuite, signUpAndSignIn, type Actor } from "../test/fixtures.js";
import {
  restoreInstancePolicy,
  stubInstancePolicy,
} from "../test/instance-policy.js";

afterEach(() => {
  restoreInstancePolicy();
});

const suite = setupSuite("Invites routes");
const { owner, outsider, requireProject, requestAs } = suite;

async function mkInvite(email: string) {
  const res = await requestAs(owner, `/projects/${suite.projectId}/invites`, {
    method: "POST",
    body: JSON.stringify({ email, role: "editor" }),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { token: string }).token;
}

const accept = (actor: Actor, token: string) =>
  requestAs(actor, `/invites/${token}/accept`, { method: "POST" });

const isMember = async (actor: Actor) => {
  const rows = await db
    .select({ role: members.role })
    .from(members)
    .where(
      and(
        eq(members.projectId, suite.projectId),
        eq(members.userId, actor.userId)
      )
    );
  return rows.length > 0;
};

describe("invites", () => {
  it("previews the invited email to a caller holding only the token", async () => {
    requireProject();
    const token = await mkInvite(outsider.email);

    const res = await requestAs(owner, `/invites/${token}`, {
      headers: { Cookie: "" },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      email: outsider.email,
      role: "editor",
      expired: false,
      accepted: false,
    });
  });

  it("keeps the preview from a signed-out caller while guest access is off, but not from an account", async () => {
    requireProject();
    const token = await mkInvite(outsider.email);
    stubInstancePolicy({ access: { guestAccess: false } });

    const signedOut = await requestAs(owner, `/invites/${token}`, {
      headers: { Cookie: "" },
    });
    expect(signedOut.status).toBe(401);

    const signedIn = await requestAs(outsider, `/invites/${token}`);
    expect(signedIn.status).toBe(200);
  });

  it("accepts an invite for the account the invite names", async () => {
    requireProject();
    const invitee = await signUpAndSignIn("Invites Invitee");
    const token = await mkInvite(invitee.email);

    const res = await accept(invitee, token);
    expect(res.status).toBe(200);
    expect(await isMember(invitee)).toBe(true);
  });

  it("accepts an invite when the addresses differ only in case", async () => {
    requireProject();
    const invitee = await signUpAndSignIn("Invites Case");
    const token = await mkInvite(invitee.email.toUpperCase());

    const res = await accept(invitee, token);
    expect(res.status).toBe(200);
    expect(await isMember(invitee)).toBe(true);
  });

  it("refuses another account with 403 invite_email_mismatch, adds no membership and leaves the invite open", async () => {
    requireProject();
    const wrong = await signUpAndSignIn("Invites Wrong");
    const token = await mkInvite("someone-else@example.com");

    const res = await accept(wrong, token);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe("invite_email_mismatch");
    expect(body.error).toBe(
      "This invite was sent to a different email address"
    );
    expect(await isMember(wrong)).toBe(false);

    const [row] = await db
      .select({ acceptedAt: invites.acceptedAt })
      .from(invites)
      .where(eq(invites.token, token));
    expect(row!.acceptedAt).toBeNull();
  });

  it("answers 410 for an expired invite held by the wrong account", async () => {
    requireProject();
    const wrong = await signUpAndSignIn("Invites Expired Wrong");
    const token = await mkInvite("someone-else@example.com");
    await db
      .update(invites)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(invites.token, token));

    const res = await accept(wrong, token);
    expect(res.status).toBe(410);
    expect(await isMember(wrong)).toBe(false);
  });

  it("answers 409 for an accepted invite held by the wrong account", async () => {
    requireProject();
    const invitee = await signUpAndSignIn("Invites Taken");
    const wrong = await signUpAndSignIn("Invites Taken Wrong");
    const token = await mkInvite(invitee.email);
    expect((await accept(invitee, token)).status).toBe(200);

    const res = await accept(wrong, token);
    expect(res.status).toBe(409);
    expect(await isMember(wrong)).toBe(false);
  });

  it("never downgrades an existing owner or editor when accepting a lower-role invite, and still upgrades a viewer", async () => {
    requireProject();
    const project = await suite.throwawayProject("Role Guard");

    const inviteInto = async (email: string, role: "viewer" | "editor") => {
      const res = await requestAs(
        project.owner,
        `/projects/${project.id}/invites`,
        {
          method: "POST",
          body: JSON.stringify({ email, role }),
        }
      );
      expect(res.status).toBe(201);
      return ((await res.json()) as { token: string }).token;
    };

    const roleInProject = async (userId: string) => {
      const [row] = await db
        .select({ role: members.role })
        .from(members)
        .where(
          and(eq(members.projectId, project.id), eq(members.userId, userId))
        );
      return row?.role ?? null;
    };

    // Sole owner changes email to match a pending viewer invite and accepts it:
    // role must stay owner so the last-owner invariant cannot be broken.
    const ownerNewEmail = `owner-guard-${crypto.randomUUID()}@example.com`;
    const viewerTokenForOwner = await inviteInto(ownerNewEmail, "viewer");
    await db
      .update(users)
      .set({ email: ownerNewEmail })
      .where(eq(users.id, project.owner.userId));
    expect((await accept(project.owner, viewerTokenForOwner)).status).toBe(200);
    expect(await roleInProject(project.owner.userId)).toBe("owner");

    // Existing editor accepting a viewer invite keeps editor.
    const editorNewEmail = `editor-guard-${crypto.randomUUID()}@example.com`;
    const viewerTokenForEditor = await inviteInto(editorNewEmail, "viewer");
    await db
      .update(users)
      .set({ email: editorNewEmail })
      .where(eq(users.id, project.editor.userId));
    expect((await accept(project.editor, viewerTokenForEditor)).status).toBe(
      200
    );
    expect(await roleInProject(project.editor.userId)).toBe("editor");

    // Existing viewer accepting an editor invite is upgraded to editor.
    const viewerActor = await signUpAndSignIn("Invites Upgrade Viewer");
    const joinAsViewer = await inviteInto(viewerActor.email, "viewer");
    expect((await accept(viewerActor, joinAsViewer)).status).toBe(200);
    expect(await roleInProject(viewerActor.userId)).toBe("viewer");

    const viewerNewEmail = `viewer-upgrade-${crypto.randomUUID()}@example.com`;
    const editorTokenForViewer = await inviteInto(viewerNewEmail, "editor");
    await db
      .update(users)
      .set({ email: viewerNewEmail })
      .where(eq(users.id, viewerActor.userId));
    expect((await accept(viewerActor, editorTokenForViewer)).status).toBe(200);
    expect(await roleInProject(viewerActor.userId)).toBe("editor");
  });
});

type Received = { id: number; projectName: string; role: string }[];

const received = async (actor: Actor) => {
  const res = await requestAs(actor, "/me/invites");
  expect(res.status).toBe(200);
  return (await res.json()) as Received;
};

const invitesUrl = () => `/projects/${suite.projectId}/invites`;

const invite = (actor: Actor, email: string, role: string) =>
  requestAs(actor, invitesUrl(), {
    method: "POST",
    body: JSON.stringify({ email, role }),
  });

describe("renewing an invite", () => {
  it("keeps the link already sent, says so, and takes the new role", async () => {
    requireProject();
    const email = `renewed-${crypto.randomUUID()}@example.com`;
    const first = await (await invite(owner, email, "viewer")).json();
    expect(first.renewed).toBe(false);
    const again = await (await invite(owner, email, "editor")).json();
    expect(again).toMatchObject({
      id: first.id,
      token: first.token,
      role: "editor",
      renewed: true,
    });
  });

  it("revives an expired link under the same address", async () => {
    requireProject();
    const invitee = await signUpAndSignIn("Invites Revived");
    const token = await mkInvite(invitee.email);
    await db
      .update(invites)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(invites.token, token));
    expect(await mkInvite(invitee.email)).toBe(token);
    expect((await accept(invitee, token)).status).toBe(200);
  });
});

describe("invites an editor sent", () => {
  it("lets them see and revoke their own and nobody else's, where the project lets editors invite", async () => {
    requireProject();
    await withProjectPolicyForTest(
      suite.projectId,
      { sharing: { whoMayInvite: "editor" } },
      async () => {
        const mail = (name: string) =>
          `${name}-${crypto.randomUUID()}@example.com`;
        const theirs = await (
          await invite(suite.editor, mail("theirs"), "viewer")
        ).json();
        const adminsEmail = mail("admins");
        const admins = await (await invite(owner, adminsEmail, "admin")).json();

        const listed = await requestAs(suite.editor, invitesUrl());
        expect(await listed.json()).toEqual([
          expect.objectContaining({ id: theirs.id, token: theirs.token }),
        ]);
        expect((await requestAs(suite.viewer, invitesUrl())).status).toBe(403);

        // Not theirs to see, to take down, or to talk down to a lower role.
        expect((await invite(suite.editor, adminsEmail, "viewer")).status).toBe(
          403
        );
        const revoke = (id: number) =>
          requestAs(suite.editor, `/invites/${id}`, { method: "DELETE" });
        expect((await revoke(admins.id)).status).toBe(404);
        expect((await revoke(theirs.id)).status).toBe(204);
      }
    );
  });
});

/** A second project, with the owner and `actors` in it. */
async function withSharedProject(
  actors: Actor[],
  run: (projectId: number) => Promise<void>
) {
  const [project] = await db
    .insert(projects)
    .values({ name: "Invites shared project" })
    .returning({ id: projects.id });
  const { id } = project!;
  try {
    await db.insert(members).values(
      [owner, ...actors].map(({ userId }) => ({
        projectId: id,
        userId,
        role: "viewer" as const,
      }))
    );
    await run(id);
  } finally {
    await db.delete(projects).where(eq(projects.id, id));
  }
}

const answer = async (actor: Actor, id: number, how: "accept" | "decline") =>
  (await requestAs(actor, `/me/invites/${id}/${how}`, { method: "POST" }))
    .status;

describe("invites received in the app", () => {
  it("offers an unverified account nothing from someone it shares no project with", async () => {
    requireProject();
    const squatter = await signUpAndSignIn("Invites Squatter");
    const token = await mkInvite(squatter.email);
    const [row] = await db
      .select({ id: invites.id })
      .from(invites)
      .where(eq(invites.token, token));

    expect(await received(squatter)).toEqual([]);
    expect(await answer(squatter, row!.id, "accept")).toBe(404);
    expect(await answer(squatter, row!.id, "decline")).toBe(404);
    expect(await isMember(squatter)).toBe(false);

    // Sharing one with somebody else in the project vouches for nothing.
    const [elsewhere] = await db
      .insert(projects)
      .values({ name: "Invites elsewhere" })
      .returning({ id: projects.id });
    try {
      await db.insert(members).values(
        [squatter, suite.editor].map(({ userId }) => ({
          projectId: elsewhere!.id,
          userId,
          role: "viewer" as const,
        }))
      );
      expect(await received(squatter)).toEqual([]);
    } finally {
      await db.delete(projects).where(eq(projects.id, elsewhere!.id));
    }

    // The link still works, as it always did.
    expect((await accept(squatter, token)).status).toBe(200);
  });

  it("stops offering it once the inviter has left the project they shared", async () => {
    requireProject();
    const collaborator = await signUpAndSignIn("Invites Collaborator");
    await withSharedProject([collaborator], async (sharedId) => {
      await mkInvite(collaborator.email);
      const [waiting] = await received(collaborator);
      expect(waiting).toBeDefined();

      await db
        .delete(members)
        .where(
          and(eq(members.projectId, sharedId), eq(members.userId, owner.userId))
        );
      expect(await received(collaborator)).toEqual([]);
      expect(await answer(collaborator, waiting!.id, "accept")).toBe(404);
      expect(await answer(collaborator, waiting!.id, "decline")).toBe(404);
    });
  });

  it("offers a verified account its invite whoever sent it", async () => {
    requireProject();
    const verified = await signUpAndSignIn("Invites Verified");
    await db
      .update(users)
      .set({ emailVerified: true })
      .where(eq(users.id, verified.userId));
    await mkInvite(verified.email);
    const [waiting] = await received(verified);
    expect(await answer(verified, waiting!.id, "accept")).toBe(200);
  });

  it("shows an invite to the account it names, without its token, and joins from there", async () => {
    requireProject();
    const invitee = await signUpAndSignIn("Invites Inbox");
    await withSharedProject([invitee], async () => {
      await mkInvite(invitee.email);

      const [waiting] = await received(invitee);
      expect(waiting).toMatchObject({ role: "editor" });
      expect(waiting).not.toHaveProperty("token");
      expect(await received(outsider)).not.toContainEqual(
        expect.objectContaining({ id: waiting!.id })
      );

      const path = `/me/invites/${waiting!.id}/accept`;
      expect((await requestAs(outsider, path, { method: "POST" })).status).toBe(
        404
      );
      const joined = await requestAs(invitee, path, { method: "POST" });
      expect(await joined.json()).toEqual({ projectId: suite.projectId });
      expect(await isMember(invitee)).toBe(true);
      expect(await received(invitee)).toEqual([]);
    });
  });

  it("remembers that a removed member had joined, and tells nobody else so", async () => {
    requireProject();
    const invitee = await signUpAndSignIn("Invites Removed");
    const joinedBefore = async (actor: Actor) => {
      const res = await requestAs(actor, "/me/membership-history");
      return ((await res.json()) as { joinedBefore: boolean }).joinedBefore;
    };
    expect(await joinedBefore(invitee)).toBe(false);

    await accept(invitee, await mkInvite(invitee.email));
    const removed = await requestAs(
      owner,
      `/projects/${suite.projectId}/members/${invitee.userId}`,
      { method: "DELETE" }
    );
    expect(removed.ok).toBe(true);
    expect(await joinedBefore(invitee)).toBe(true);
    expect(await joinedBefore(outsider)).toBe(false);
  });

  it("declines one, tells its sender, and offers it again once it is renewed", async () => {
    requireProject();
    const invitee = await signUpAndSignIn("Invites Declined");
    await withSharedProject([invitee], async () => {
      await mkInvite(invitee.email);
      const [waiting] = await received(invitee);
      const declined = await requestAs(
        invitee,
        `/me/invites/${waiting!.id}/decline`,
        { method: "POST" }
      );
      expect(declined.status).toBe(204);
      expect(await received(invitee)).toEqual([]);

      const pending = async () =>
        (
          (await (await requestAs(owner, invitesUrl())).json()) as {
            id: number;
            declinedAt: string | null;
          }[]
        ).find(({ id }) => id === waiting!.id)!;
      expect((await pending()).declinedAt).not.toBeNull();

      await mkInvite(invitee.email);
      expect((await pending()).declinedAt).toBeNull();
      expect(await received(invitee)).toHaveLength(1);
    });
  });

  it("offers nothing to an account that took the address after the invite was sent", async () => {
    requireProject();
    const email = `claimed-${crypto.randomUUID()}@example.com`;
    await mkInvite(email);
    const claimer = await signUpAndSignIn("Invites Claimer");
    await withSharedProject([claimer], async () => {
      const claim = (emailVerified: boolean) =>
        db
          .update(users)
          .set({ email, emailVerified, updatedAt: new Date(Date.now() + 1000) })
          .where(eq(users.id, claimer.userId));
      await claim(false);
      expect(await received(claimer)).toEqual([]);
      await claim(true);
      expect(await received(claimer)).toHaveLength(1);
    });
  });

  it("answers the inviter the same whether or not an account has the address", async () => {
    requireProject();
    const known = await signUpAndSignIn("Invites Known");
    const shape = async (email: string) => {
      const res = await invite(owner, email, "viewer");
      return [res.status, Object.keys(await res.json()).sort()];
    };
    expect(await shape(known.email)).toEqual(
      await shape(`unknown-${crypto.randomUUID()}@example.com`)
    );
  });
});

describe("an invite already used", () => {
  it("names the project only to someone who is in it", async () => {
    requireProject();
    const invitee = await signUpAndSignIn("Invites Used");
    const token = await mkInvite(invitee.email);
    await accept(invitee, token);
    const memberOf = async (actor: Actor) =>
      (await (await requestAs(actor, `/invites/${token}`)).json()).memberOf;
    expect(await memberOf(invitee)).toBe(suite.projectId);
    expect(await memberOf(outsider)).toBeNull();
  });
});

describe("the member list", () => {
  it("gives email addresses to admins only", async () => {
    requireProject();
    const emails = async (actor: Actor) =>
      (
        (await (
          await requestAs(actor, `/projects/${suite.projectId}/members`)
        ).json()) as { user: { email?: string } }[]
      ).map(({ user }) => user.email);
    expect(await emails(owner)).toContain(suite.viewer.email);
    for (const actor of [suite.editor, suite.viewer]) {
      expect((await emails(actor)).filter(Boolean)).toEqual([]);
    }
  });
});
