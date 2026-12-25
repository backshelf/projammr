import { afterAll, describe, expect, it } from "bun:test";
import { SETTINGS } from "@workspace/settings";
import { stubEnv, unstubAllEnvs } from "@workspace/test/env";
import { desc, eq } from "drizzle-orm";
import { app } from "../app.js";
import { db } from "../db/index.js";
import { markSeen, revokeUserSessions } from "../db/queries/auth-sessions.js";
import { getInstanceUser } from "../db/queries/instance-users.js";
import { instanceRows, setRegistration } from "../db/queries/settings.js";
import { checkLockout, recordFailure } from "../db/queries/signin-attempts.js";
import { adminAudit } from "../db/schema/admin-audit.js";
import { users, type InstanceRole } from "../db/schema/auth.js";
import { instanceSettingValues, settingsAudit } from "../db/schema/settings.js";
import { redirectLogs } from "../lib/log.js";
import { appVersion } from "../lib/version.js";
import {
  authUrl,
  baseUrl,
  cookieHeaders,
  distinctCallerEnv,
  password,
  setupSuite,
  signUpAndSignIn,
  type Actor,
} from "../test/fixtures.js";
import {
  restoreInstancePolicy,
  stubInstancePolicy,
} from "../test/instance-policy.js";

/**
 * The instance-wide surfaces, driven through the app: what a signed-out caller
 * may know about the instance, what a closed instance does with a sign-up, and
 * who `/admin/*` answers at all.
 *
 * This file runs in the serial phase. Registration and instance roles are
 * process-wide state on the one instance every suite shares — flipping
 * registration closed while another file is signing its actors up would fail
 * that file rather than this one.
 */
const suite = setupSuite("Instance");
const { owner, editor } = suite;

/** Every public setting at its default, as a fresh instance carries them. */
const PUBLIC_DEFAULTS = Object.fromEntries(
  Object.values(SETTINGS)
    .filter(({ audience }) => audience === "public")
    .map((definition) => [definition.key, definition.default])
);

/** The instance's own settings, as `PATCH /settings/:scope/:id` addresses them. */
const INSTANCE_SETTINGS = "/settings/instance/instance";

/**
 * An account promoted straight in the row. An instance that was claimed long
 * ago has an admin already and no way to hand the role to a test's own actor
 * through the API, so the test writes it the way the bootstrap would have.
 */
const setRole = (actor: Actor, instanceRole: InstanceRole) =>
  db.update(users).set({ instanceRole }).where(eq(users.id, actor.userId));

const setDisabled = (actor: Actor, disabled: boolean) =>
  db
    .update(users)
    .set({ disabledAt: disabled ? new Date() : null })
    .where(eq(users.id, actor.userId));

/** Every `admin_audit` row naming this account as the target, newest first. */
const auditRowsAbout = (actor: Actor) =>
  db
    .select()
    .from(adminAudit)
    .where(eq(adminAudit.targetUserId, actor.userId))
    .orderBy(desc(adminAudit.id));

/** A sign-up straight at Better Auth, from an address the suite has not used. */
const signUp = (email: string) =>
  app.request(
    `${baseUrl}${authUrl}/sign-up/email`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, name: "Newcomer" }),
    },
    distinctCallerEnv()
  );

const uniqueEmail = (label: string) =>
  `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;

/** An invite the suite's owner sent, which is what a closed instance admits. */
async function invite(email: string): Promise<void> {
  const res = await app.request(
    `${baseUrl}/projects/${suite.projectId}/invites`,
    {
      method: "POST",
      headers: cookieHeaders(owner.cookie),
      body: JSON.stringify({ email, role: "editor" }),
    }
  );
  expect(res.status).toBe(201);
}

afterAll(async () => {
  // Leave the instance as every other suite expects to find it.
  await setRegistration("open", null);
  if (!suite.setUpFailed) {
    await setRole(owner, "user");
    await setRole(editor, "user");
    await setDisabled(editor, false);
  }
});

describe("GET /api/instance", () => {
  it("reports registration state, brand, and live instance policy to signed-out callers", async () => {
    suite.requireProject();
    await setRegistration("closed", null);

    const closedRes = await app.request(`${baseUrl}/instance`);
    expect(closedRes.status).toBe(200);
    expect(await closedRes.json()).toEqual({
      registration: "closed",
      hasUsers: true,
      emailEnabled: false,
      updateCheck: false,
      version: appVersion,
      passwordMin: 8,
      passwordMax: 128,
      guestAccess: true,
      selfDeletion: true,
      brand: {
        name: "Projammr",
        logoImageId: null,
        iconImageId: null,
        themeColour: "#080808",
        backgroundColour: "#080808",
        logoImagePath: null,
        iconImagePath: null,
      },
      settings: {
        ...PUBLIC_DEFAULTS,
        "instance-access.registration": "closed",
      },
    });

    await setRegistration("open", null);
    stubInstancePolicy({
      access: {
        passwordMin: 12,
        passwordMax: 64,
        guestAccess: false,
        selfDeletion: false,
      },
      integrations: { updateCheck: true },
    });
    try {
      const live = await (await app.request(`${baseUrl}/instance`)).json();
      expect(live).toMatchObject({
        registration: "open",
        passwordMin: 12,
        passwordMax: 64,
        guestAccess: false,
        selfDeletion: false,
        updateCheck: true,
      });
    } finally {
      restoreInstancePolicy();
    }
  });
});

describe("closed registration", () => {
  it("refuses a stranger while closed, admits an invited address, and admits anyone once reopened", async () => {
    suite.requireProject();
    const invitedEmail = uniqueEmail("invited");
    await invite(invitedEmail);
    await setRegistration("closed", null);

    const refused = await signUp(uniqueEmail("stranger"));
    expect(refused.status).toBe(403);
    expect((await refused.text()).toLowerCase()).toContain(
      "registration is closed"
    );

    const admitted = await signUp(invitedEmail);
    expect(admitted.status).toBe(200);
    expect((await admitted.json()).user.email).toBe(invitedEmail);

    await setRegistration("open", null);
    expect((await signUp(uniqueEmail("welcome"))).status).toBe(200);
  });

  // Closed is the state every real instance settles in the moment its first
  // account is created, so a guest caught by the registration gate would take
  // every share page on every deployment with it.
  it("still signs a share-page guest in", async () => {
    suite.requireProject();
    await setRegistration("closed", null);

    const res = await app.request(
      `${baseUrl}${authUrl}/sign-in/anonymous`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
      distinctCallerEnv()
    );

    expect(res.status).toBe(200);
    expect((await res.json()).user.isAnonymous).toBe(true);
  });

  it("still requires email verification on an invite-only instance with mail enabled so an invited address cannot be squatted into a live session", async () => {
    suite.requireProject();
    const invitedEmail = uniqueEmail("squat-target");
    await invite(invitedEmail);
    await setRegistration("closed", null);
    // Warm the instance rows cache so `cachedRegistrationMode()` reports "closed".
    await instanceRows();

    const cacheKeys = [
      require.resolve("../lib/env.js"),
      require.resolve("../lib/mail.js"),
      require.resolve("../lib/auth-mail.js"),
      require.resolve("../auth.js"),
    ];
    const saved = cacheKeys.map((key) => [key, require.cache[key]] as const);
    const mailLines: string[] = [];
    const restoreLogs = redirectLogs((line) => mailLines.push(line));
    try {
      for (const key of cacheKeys) delete require.cache[key];
      stubEnv("SMTP_URL", "json");
      stubEnv("MAIL_FROM", "Projammr <noreply@test>");
      stubEnv("MCP_DISABLED", "1");

      const { auth: mailAuth } = await import("../auth.js");

      // Squatter tries to register the invited address without proving inbox control.
      const signUpRes = await mailAuth.handler(
        new Request("http://localhost:3000/api/auth/sign-up/email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: invitedEmail,
            password,
            name: "Squatter",
          }),
        })
      );
      expect(signUpRes.status).toBe(200);
      const signUpBody = (await signUpRes.json()) as {
        token: string | null;
      };
      expect(signUpBody.token).toBeNull();
      expect(signUpRes.headers.get("set-cookie")).toBeNull();

      // Verification mail was dispatched to the invited address.
      expect(
        mailLines.some(
          (line) => line.includes(invitedEmail) && line.includes("Verify")
        )
      ).toBe(true);

      // Squatter cannot sign in before the real inbox verifies the email.
      const signInRes = await mailAuth.handler(
        new Request("http://localhost:3000/api/auth/sign-in/email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: invitedEmail, password }),
        })
      );
      expect(signInRes.status).toBe(403);
      expect((await signInRes.json()).code).toBe("EMAIL_NOT_VERIFIED");
    } finally {
      restoreLogs();
      unstubAllEnvs();
      for (const [key, entry] of saved) {
        if (entry) require.cache[key] = entry;
        else delete require.cache[key];
      }
      await setRegistration("open", null);
    }
  });
});

describe("a disabled account", () => {
  it("stops both existing sessions and fresh sign-ins from resolving", async () => {
    suite.requireProject();
    const actor = await signUpAndSignIn("Instance Disabled");
    expect((await suite.requestAs(actor, "/me")).status).toBe(200);

    await setDisabled(actor, true);
    expect((await suite.requestAs(actor, "/me")).status).toBe(401);

    const signIn = await app.request(
      `${baseUrl}${authUrl}/sign-in/email`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: actor.email, password }),
      },
      distinctCallerEnv()
    );
    const freshCookie = signIn.headers.get("set-cookie");
    expect(freshCookie).toBeTruthy();
    expect(
      (
        await app.request(`${baseUrl}/me`, {
          headers: { Cookie: freshCookie! },
        })
      ).status
    ).toBe(401);
  });
});

describe("GET /admin/storage repositories and sharing", () => {
  it("says what each project's bytes are, and gives the instance a sharing line", async () => {
    suite.requireProject();
    // A project is listed once it stores something.
    await suite.uploadAsset("stored.jpeg");
    await setRole(owner, "admin");

    const res = await suite.request("owner", "/admin/storage");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      projects: { usedBytes: number; parts: Record<string, number> }[];
      sharing: { projects: number; savedBytes: number };
    };
    expect(body.projects.length).toBeGreaterThan(0);
    for (const project of body.projects) {
      expect(Object.keys(project.parts).sort()).toEqual([
        "attachmentBytes",
        "audioBytes",
        "imageBytes",
        "repositoryBytes",
      ]);
    }
    expect(typeof body.sharing.projects).toBe("number");
    expect(typeof body.sharing.savedBytes).toBe("number");
    await setRole(owner, "user");
  });
});

describe("/admin is invisible to everyone else", () => {
  it("answers 401 to a signed-out caller and 404 to a non-admin across admin endpoints", async () => {
    suite.requireProject();
    await setRole(owner, "user");

    expect((await suite.request("anonymous", "/admin/storage")).status).toBe(
      401
    );
    expect((await suite.request("owner", "/admin/storage")).status).toBe(404);
    expect((await suite.request("owner", "/admin/users")).status).toBe(404);
    expect(
      (
        await suite.request("owner", `/admin/users/${editor.userId}`, {
          method: "PATCH",
          body: JSON.stringify({ instanceRole: "admin" }),
        })
      ).status
    ).toBe(404);
    expect(
      (
        await suite.request(
          "owner",
          `/admin/users/${editor.userId}/reset-link`,
          { method: "POST" }
        )
      ).status
    ).toBe(404);
  });
});

describe("registration as an instance setting", () => {
  it("is read/written through settings with audit, reflected on /instance, and rejects unknown modes", async () => {
    suite.requireProject();
    await setRole(owner, "admin");
    await setRegistration("open", null);

    expect(
      (
        await suite.request("owner", INSTANCE_SETTINGS, {
          method: "PATCH",
          body: JSON.stringify({
            "instance-access.registration": "invite-only",
          }),
        })
      ).status
    ).toBe(400);

    const written = await suite.request("owner", INSTANCE_SETTINGS, {
      method: "PATCH",
      body: JSON.stringify({ "instance-access.registration": "closed" }),
    });
    expect(written.status).toBe(200);
    expect(
      (await (await app.request(`${baseUrl}/instance`)).json()).registration
    ).toBe("closed");

    const [row] = await db
      .select()
      .from(instanceSettingValues)
      .where(eq(instanceSettingValues.key, "instance-access.registration"));
    expect(row).toMatchObject({ value: "closed", updatedBy: owner.userId });
    const [change] = await db
      .select()
      .from(settingsAudit)
      .where(eq(settingsAudit.key, "instance-access.registration"))
      .orderBy(desc(settingsAudit.id))
      .limit(1);
    expect(change).toMatchObject({
      scope: "instance",
      old: "open",
      new: "closed",
      actorId: owner.userId,
    });

    await setRegistration("open", null);
  });
});

describe("the admin API", () => {
  it("lists accounts a page at a time, with what each one is using", async () => {
    suite.requireProject();
    await setRole(owner, "admin");

    const res = await suite.request("owner", "/admin/users?page=1&pageSize=3");

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.rows.length).toBeLessThanOrEqual(3);
    expect(body.rowCount).toBeGreaterThan(body.rows.length);
    expect(body).toMatchObject({ page: 1, pageSize: 3 });
    expect(Object.keys(body.rows[0]).sort()).toEqual([
      "createdAt",
      "disabled",
      "email",
      "id",
      "instanceRole",
      "lastSeenAt",
      "name",
      "projectCount",
      "storageBytes",
    ]);
  });

  it("remembers when an account was last seen once it has signed out, without ending its other sessions", async () => {
    suite.requireProject();
    await setRole(owner, "admin");
    const member = await signUpAndSignIn("Instance Seen");
    const read = async () => {
      const [row] = await db
        .select({ lastSeenAt: users.lastSeenAt, updatedAt: users.updatedAt })
        .from(users)
        .where(eq(users.id, member.userId));
      return row!;
    };
    const before = await read();
    expect(before.lastSeenAt).toBeInstanceOf(Date);

    await revokeUserSessions(member.userId);

    const account = await getInstanceUser(member.userId);
    expect(account.lastSeenAt).toEqual(before.lastSeenAt);
    await markSeen(member.userId);
    const after = await read();
    expect(after.lastSeenAt!.getTime()).toBeGreaterThanOrEqual(
      before.lastSeenAt!.getTime()
    );
    expect(after.updatedAt).toEqual(before.updatedAt);
  });

  it("promotes (keeping session), demotes (revoking session), disables (revoking session), and 404s unknown users", async () => {
    suite.requireProject();
    await setRole(owner, "admin");
    const promoted = await signUpAndSignIn("Instance Promoted");
    expect((await suite.requestAs(promoted, "/admin/storage")).status).toBe(
      404
    );

    const promoteRes = await suite.request(
      "owner",
      `/admin/users/${promoted.userId}`,
      { method: "PATCH", body: JSON.stringify({ instanceRole: "admin" }) }
    );
    expect(promoteRes.status).toBe(200);
    expect((await suite.requestAs(promoted, "/admin/storage")).status).toBe(
      200
    );
    expect((await auditRowsAbout(promoted))[0]).toMatchObject({
      action: "role_changed",
      detail: { from: "user", to: "admin" },
    });

    const demoteRes = await suite.request(
      "owner",
      `/admin/users/${promoted.userId}`,
      { method: "PATCH", body: JSON.stringify({ instanceRole: "user" }) }
    );
    expect(demoteRes.status).toBe(200);
    expect((await suite.requestAs(promoted, "/me")).status).toBe(401);

    const disabled = await signUpAndSignIn("Instance Admin Disabled");
    const disableRes = await suite.request(
      "owner",
      `/admin/users/${disabled.userId}`,
      { method: "PATCH", body: JSON.stringify({ disabled: true }) }
    );
    expect(disableRes.status).toBe(200);
    expect((await suite.requestAs(disabled, "/me")).status).toBe(401);
    expect((await auditRowsAbout(disabled))[0]).toMatchObject({
      action: "account_disabled",
    });

    expect(
      (
        await suite.request("owner", "/admin/users/not-a-user", {
          method: "PATCH",
          body: JSON.stringify({ disabled: true }),
        })
      ).status
    ).toBe(404);
  });
});

// This instance runs with no SMTP_URL configured, so the account-driven
// reset request Better Auth normally mails a link for is disabled outright,
// and password recovery is only ever admin-issued.
describe("POST /auth/request-password-reset", () => {
  it("404s because this instance sends no mail", async () => {
    suite.requireProject();

    const res = await app.request(
      `${baseUrl}${authUrl}/request-password-reset`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: owner.email }),
      }
    );

    expect(res.status).toBe(404);
  });
});

describe("POST /admin/users/:id/reset-link", () => {
  it("resets the password once, expires on a second use, clears lockout, and 404s unknown users", async () => {
    suite.requireProject();
    await setRole(owner, "admin");
    expect(
      (
        await suite.request("owner", "/admin/users/not-a-user/reset-link", {
          method: "POST",
        })
      ).status
    ).toBe(404);

    const actor = await signUpAndSignIn("Instance Reset Link");
    for (let i = 0; i < 6; i += 1) await recordFailure(actor.email);
    expect((await checkLockout(actor.email)).locked).toBe(true);

    const minted = await suite.request(
      "owner",
      `/admin/users/${actor.userId}/reset-link`,
      { method: "POST" }
    );
    expect(minted.status).toBe(200);
    const token = new URL((await minted.json()).url).searchParams.get("token");
    expect(token).toBeTruthy();
    expect((await checkLockout(actor.email)).locked).toBe(false);
    expect((await auditRowsAbout(actor))[0]).toMatchObject({
      action: "reset_link_issued",
    });

    const newPassword = "a-freshly-reset-password";
    expect(
      (
        await app.request(`${baseUrl}${authUrl}/reset-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token, newPassword }),
        })
      ).status
    ).toBe(200);

    expect(
      (
        await app.request(
          `${baseUrl}${authUrl}/sign-in/email`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: actor.email, password: newPassword }),
          },
          distinctCallerEnv()
        )
      ).status
    ).toBe(200);

    expect(
      (
        await app.request(`${baseUrl}${authUrl}/reset-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            token,
            newPassword: "a-second-password-attempt",
          }),
        })
      ).status
    ).toBe(400);
  });
});
