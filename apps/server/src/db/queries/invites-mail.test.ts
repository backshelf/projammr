import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { stubEnv, unstubAllEnvs } from "@workspace/test/env";
import { redirectLogs } from "../../lib/log.js";
import { setupSuite } from "../../test/fixtures.js";

mock.module("dotenv/config", () => ({}));

async function loadCreateInvite(vars: Record<string, string | undefined>) {
  delete require.cache[require.resolve("../../lib/env.js")];
  delete require.cache[require.resolve("../../lib/mail.js")];
  delete require.cache[require.resolve("./invites.js")];
  for (const [key, value] of Object.entries(vars)) {
    stubEnv(key, value);
  }
  return import("./invites.js");
}

const suite = setupSuite("Invites Mail");
const { owner, requireProject } = suite;

describe("createInvite", () => {
  beforeEach(() => {
    stubEnv("BETTER_AUTH_SECRET", "test-secret");
    stubEnv("NOTES_MASTER_KEY", Buffer.alloc(32, "t").toString("base64"));
    stubEnv("SMTP_URL", undefined);
    stubEnv("MAIL_FROM", undefined);
  });

  afterEach(() => {
    unstubAllEnvs();
  });

  it("sends no mail when SMTP_URL is unset and sends the invite token once configured", async () => {
    requireProject();
    const { createInvite: noMailCreate } = await loadCreateInvite({});
    const noMailLines: string[] = [];
    const restoreNoMail = redirectLogs((line) => noMailLines.push(line));
    try {
      const invite = await noMailCreate(
        suite.projectId,
        { id: owner.userId, name: owner.name, role: "owner" },
        `no-mail-${Date.now()}@example.com`,
        "editor"
      );
      expect(invite.acceptedAt).toBeNull();
    } finally {
      restoreNoMail();
    }
    expect(noMailLines.find((line) => line.includes("sent"))).toBeUndefined();

    const { createInvite: mailCreate } = await loadCreateInvite({
      SMTP_URL: "json",
      MAIL_FROM: "Projammr <noreply@test>",
    });
    const invitedEmail = `invited-${Date.now()}@example.com`;
    const mailLines: string[] = [];
    const restoreMail = redirectLogs((line) => mailLines.push(line));
    let invite: Awaited<ReturnType<typeof mailCreate>>;
    try {
      invite = await mailCreate(
        suite.projectId,
        { id: owner.userId, name: owner.name, role: "owner" },
        invitedEmail,
        "editor"
      );
    } finally {
      restoreMail();
    }

    const sent = mailLines
      .filter((line) => line.includes(invitedEmail))
      .join("");
    expect(sent).toContain(owner.name);
    expect(sent).toContain(invite.token);
  });
});
