import { describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { setupSuite } from "../../test/fixtures.js";
import { db } from "../index.js";
import type { SessionSample } from "../schema/samples.js";
import { sessionSamples } from "../schema/session-samples.js";
import { sessions } from "../schema/sessions.js";
import {
  replaceSessionSamples,
  samplesForSessions,
} from "./session-samples.js";

const suite = setupSuite("Session samples");

const kick: SessionSample = {
  path: "Samples/kick.wav",
  kind: "project",
  status: "present",
};
const snare: SessionSample = {
  path: "/Users/x/snare.wav",
  kind: "outside",
  status: "missing",
};

describe("session samples", () => {
  it("deduplicates repeated paths to the last entry in order and cascades on session delete", async () => {
    suite.requireProject();
    const { id } = await suite.mkSession();
    await db.transaction((tx) =>
      replaceSessionSamples(tx, id, suite.projectId, [
        kick,
        snare,
        { ...kick, kind: "library", status: "missing" },
      ])
    );

    expect((await samplesForSessions([id])).get(id)).toEqual([
      snare,
      { ...kick, kind: "library", status: "missing" },
    ]);

    await db.delete(sessions).where(eq(sessions.id, id));
    expect(
      await db
        .select()
        .from(sessionSamples)
        .where(eq(sessionSamples.sessionId, id))
    ).toEqual([]);
  });
});
