import { describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { getPriorityLevels } from "../../db/queries/priority-levels.js";
import { withProjectPolicyForTest } from "../../db/queries/project-policy.js";
import { sessions } from "../../db/schema/sessions.js";
import { tracks } from "../../db/schema/tracks.js";
import { setupSuite } from "../../test/fixtures.js";
import { holdTransaction } from "../../test/held-transaction.js";
import { assignSession } from "./assign.js";

const suite = setupSuite("SessionAssign");
const {
  requireProject,
  request,
  requestAs,
  expectAccess,
  throwawayProject,
  mkTrack,
  mkCollection,
  mkSession,
  mkStatus,
  uploadAsset,
} = suite;

describe("POST /sessions/:id/assign", () => {
  it("creates a track with project defaults and links the session as main atomically", async () => {
    requireProject();
    const labelRes = await request(
      "owner",
      `/projects/${suite.projectId}/labels`,
      {
        method: "POST",
        body: JSON.stringify({ name: "Auto Default Label" }),
      }
    );
    expect(labelRes.status).toBe(201);
    const defaultLabel = (await labelRes.json()) as {
      id: number;
      name: string;
    };
    const status = await mkStatus("Assign Default Status", 25);

    const session = await mkSession({ name: "Midnight Sketch v3" });

    const res = await withProjectPolicyForTest(
      suite.projectId,
      {
        defaults: {
          artists: ["Default Artist"],
          explicit: true,
          trackStatusId: status.id,
          labelIds: [defaultLabel.id],
        },
      },
      () =>
        request("editor", `/sessions/${session.id}/assign`, {
          method: "POST",
          body: JSON.stringify({
            createTrack: { title: "  Midnight Sketch  " },
          }),
        })
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      session: { id: number; trackId: number | null; main: boolean };
      track: {
        id: number;
        title: string;
        artists: string[];
        explicit: boolean;
        statusId: number;
        projectId: number;
      };
      createdTrack: boolean;
    };

    expect(body.createdTrack).toBe(true);
    expect(body.track).toMatchObject({
      title: "Midnight Sketch",
      artists: ["Default Artist"],
      explicit: true,
      statusId: status.id,
      projectId: suite.projectId,
    });
    expect(body.session).toMatchObject({
      id: session.id,
      trackId: body.track.id,
      main: true,
    });

    const detail = (await (
      await request("viewer", `/tracks/${body.track.id}`)
    ).json()) as {
      labels: { id: number }[];
      sessions: { id: number; main: boolean }[];
    };
    expect(detail.labels.map((l) => l.id)).toEqual([defaultLabel.id]);
    expect(detail.sessions).toHaveLength(1);
    expect(detail.sessions[0]).toMatchObject({ id: session.id, main: true });
  });

  it("rejects invalid assign payloads and foreign createTrack references without modifying the session", async () => {
    requireProject();
    const session = await mkSession({ name: "Invalid Assign Session" });
    const other = await throwawayProject("ForeignAssign");

    const otherStatusRes = await requestAs(other.owner, "/statuses", {
      method: "POST",
      body: JSON.stringify({
        name: "Other Project Status",
        percentage: 10,
        projectId: other.id,
      }),
    });
    expect(otherStatusRes.status).toBe(201);
    const otherStatus = (await otherStatusRes.json()) as { id: number };

    const otherLevels = await getPriorityLevels(other.id);
    expect(otherLevels.length).toBeGreaterThan(0);

    const trackId = await mkTrack("Conflict Shape Track");

    for (const badBody of [
      {},
      { createTrack: { title: "   " } },
      { trackId, createTrack: { title: "Both" } },
      { trackId: -1 },
    ]) {
      const res = await request("editor", `/sessions/${session.id}/assign`, {
        method: "POST",
        body: JSON.stringify(badBody),
      });
      expect(res.status).toBe(400);
    }

    const badStatus = await request(
      "editor",
      `/sessions/${session.id}/assign`,
      {
        method: "POST",
        body: JSON.stringify({
          createTrack: { title: "Foreign Status", statusId: otherStatus.id },
        }),
      }
    );
    expect(badStatus.status).toBe(404);

    const badPriority = await request(
      "editor",
      `/sessions/${session.id}/assign`,
      {
        method: "POST",
        body: JSON.stringify({
          createTrack: {
            title: "Foreign Priority",
            priorityId: otherLevels[0]!.id,
          },
        }),
      }
    );
    expect(badPriority.status).toBe(400);

    const after = (await (
      await request("viewer", `/sessions/${session.id}`)
    ).json()) as { trackId: number | null; main: boolean };
    expect(after.trackId).toBeNull();
    expect(after.main).toBe(false);
  });

  it("promotes the first set on an empty track to main and keeps later sets non-main", async () => {
    requireProject();
    const trackId = await mkTrack("Empty Target Track");
    const first = await mkSession({ name: "First Set" });
    const second = await mkSession({ name: "Second Set" });
    const thirdUnlinkedMain = await mkSession({
      name: "Unlinked Main Set",
      main: true,
    });

    const res1 = await request("editor", `/sessions/${first.id}/assign`, {
      method: "POST",
      body: JSON.stringify({ trackId }),
    });
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as {
      session: { id: number; trackId: number | null; main: boolean };
      track: { id: number };
      createdTrack: boolean;
    };
    expect(body1.createdTrack).toBe(false);
    expect(body1.track.id).toBe(trackId);
    expect(body1.session).toMatchObject({
      id: first.id,
      trackId,
      main: true,
    });

    const res2 = await request("editor", `/sessions/${second.id}/assign`, {
      method: "POST",
      body: JSON.stringify({ trackId }),
    });
    expect(res2.status).toBe(200);
    const body2 = (await res2.json()) as {
      session: { id: number; trackId: number | null; main: boolean };
      createdTrack: boolean;
    };
    expect(body2.createdTrack).toBe(false);
    expect(body2.session).toMatchObject({
      id: second.id,
      trackId,
      main: false,
    });

    // An unlinked session carrying main=true must normalize to main=false
    // rather than clobbering the track's existing main or failing with 23505.
    const res3 = await request(
      "editor",
      `/sessions/${thirdUnlinkedMain.id}/assign`,
      {
        method: "POST",
        body: JSON.stringify({ trackId }),
      }
    );
    expect(res3.status).toBe(200);
    expect((await res3.json()).session).toMatchObject({
      id: thirdUnlinkedMain.id,
      trackId,
      main: false,
    });

    // Re-assigning the existing main to the same track stays main.
    const resAgain = await request("editor", `/sessions/${first.id}/assign`, {
      method: "POST",
      body: JSON.stringify({ trackId }),
    });
    expect(resAgain.status).toBe(200);
    expect((await resAgain.json()).session.main).toBe(true);

    // A track that already has a non-main session keeps the next assigned set non-main.
    const nonMainTrack = await mkTrack("Pre-occupied Non-Main Track");
    await mkSession({ trackId: nonMainTrack, name: "Existing Non-Main" });
    const incoming = await mkSession({ name: "Second On Non-Main Track" });
    const resIncoming = await request(
      "editor",
      `/sessions/${incoming.id}/assign`,
      {
        method: "POST",
        body: JSON.stringify({ trackId: nonMainTrack }),
      }
    );
    expect(resIncoming.status).toBe(200);
    expect((await resIncoming.json()).session).toMatchObject({
      trackId: nonMainTrack,
      main: false,
    });
  });

  it("rejects cross-project and nonexistent trackIds with 404", async () => {
    requireProject();
    const session = await mkSession({ name: "Cross Project Session" });
    const other = await throwawayProject("OtherTrack");
    const otherTrackRes = await requestAs(other.owner, "/tracks", {
      method: "POST",
      body: JSON.stringify({
        title: "Foreign Track",
        artists: ["A"],
        projectId: other.id,
      }),
    });
    expect(otherTrackRes.status).toBe(201);
    const otherTrack = (await otherTrackRes.json()) as { id: number };

    const foreign = await request("editor", `/sessions/${session.id}/assign`, {
      method: "POST",
      body: JSON.stringify({ trackId: otherTrack.id }),
    });
    expect(foreign.status).toBe(404);

    const missing = await request("editor", `/sessions/${session.id}/assign`, {
      method: "POST",
      body: JSON.stringify({ trackId: 999_999_999 }),
    });
    expect(missing.status).toBe(404);

    const after = (await (
      await request("viewer", `/sessions/${session.id}`)
    ).json()) as { trackId: number | null };
    expect(after.trackId).toBeNull();
  });

  it("serializes concurrent trackId assignments so exactly one session becomes main", async () => {
    requireProject();
    const trackId = await mkTrack("Concurrent Assign Race Track");
    const racers = await Promise.all([
      mkSession({ name: "Assign Racer 1" }),
      mkSession({ name: "Assign Racer 2" }),
      mkSession({ name: "Assign Racer 3" }),
    ]);

    const responses = await Promise.all(
      racers.map((s) =>
        request("editor", `/sessions/${s.id}/assign`, {
          method: "POST",
          body: JSON.stringify({ trackId }),
        })
      )
    );

    const mains: boolean[] = [];
    for (const res of responses) {
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        session: { trackId: number | null; main: boolean };
      };
      expect(body.session.trackId).toBe(trackId);
      mains.push(body.session.main);
    }
    expect(mains.filter(Boolean)).toHaveLength(1);

    const dbRows = await db
      .select({ id: sessions.id, main: sessions.main })
      .from(sessions)
      .where(eq(sessions.trackId, trackId));
    expect(dbRows).toHaveLength(3);
    expect(dbRows.filter((r) => r.main)).toHaveLength(1);
  });

  it("deterministically queues a second trackId assignment behind the first under track lock", async () => {
    requireProject();
    const trackId = await mkTrack("Held Lock Assign Track");
    const s1 = await mkSession({ name: "Held Racer 1" });
    const s2 = await mkSession({ name: "Held Racer 2" });

    // Hold a lock on s1 so assignSession(s1) acquires the track lock first and
    // pauses before updating s1; assignSession(s2) must block on the track lock
    // until s1 commits, then observe s1 and settle on main=false.
    const held = await holdTransaction(async (tx) => {
      await tx
        .select({ id: sessions.id })
        .from(sessions)
        .where(eq(sessions.id, s1.id))
        .for("update");
    });

    const p1 = assignSession(s1.id, suite.projectId, { trackId });
    await held.blocking();
    const p2 = assignSession(s2.id, suite.projectId, { trackId });
    await held.blocking(2);
    await held.commit();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.session.main).toBe(true);
    expect(r2.session.main).toBe(false);
  });
});

describe("POST /sessions/:id/unassign", () => {
  async function createAssignedTrack(name: string) {
    const session = await mkSession({ name });
    const res = await request("editor", `/sessions/${session.id}/assign`, {
      method: "POST",
      body: JSON.stringify({ createTrack: { title: name } }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      session: { id: number; trackId: number; main: boolean };
      track: { id: number; title: string };
    };
    return { session: body.session, track: body.track };
  }

  it("unlinks a session without deleting the track when revertCreatedTrackId is omitted", async () => {
    requireProject();
    const { session, track } = await createAssignedTrack("Keep Track Plain");

    const res = await request("editor", `/sessions/${session.id}/unassign`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      session: { id: number; trackId: number | null; main: boolean };
      trackRemoved: boolean;
    };
    expect(body.trackRemoved).toBe(false);
    expect(body.session).toMatchObject({
      id: session.id,
      trackId: null,
      main: false,
    });

    expect((await request("viewer", `/tracks/${track.id}`)).status).toBe(200);
  });

  it("deletes a pristine auto-created track on undo, including when default labels were applied", async () => {
    requireProject();
    const labelRes = await request(
      "owner",
      `/projects/${suite.projectId}/labels`,
      {
        method: "POST",
        body: JSON.stringify({ name: "Undo Pristine Default Label" }),
      }
    );
    expect(labelRes.status).toBe(201);
    const defaultLabel = (await labelRes.json()) as { id: number };

    const session = await mkSession({ name: "Pristine Undo Set" });

    await withProjectPolicyForTest(
      suite.projectId,
      { defaults: { labelIds: [defaultLabel.id] } },
      async () => {
        const assigned = await request(
          "editor",
          `/sessions/${session.id}/assign`,
          {
            method: "POST",
            body: JSON.stringify({
              createTrack: { title: "Pristine Undo Track" },
            }),
          }
        );
        expect(assigned.status).toBe(200);
        const { track } = (await assigned.json()) as { track: { id: number } };

        const undone = await request(
          "editor",
          `/sessions/${session.id}/unassign`,
          {
            method: "POST",
            body: JSON.stringify({ revertCreatedTrackId: track.id }),
          }
        );
        expect(undone.status).toBe(200);
        const body = (await undone.json()) as {
          session: { id: number; trackId: number | null; main: boolean };
          trackRemoved: boolean;
        };
        expect(body.trackRemoved).toBe(true);
        expect(body.session).toMatchObject({
          id: session.id,
          trackId: null,
          main: false,
        });

        expect((await request("viewer", `/tracks/${track.id}`)).status).toBe(
          404
        );
      }
    );
  });

  it("preserves the track when inline notes or track fields were edited before undo", async () => {
    requireProject();
    const { session, track } = await createAssignedTrack("Edited Track Undo");

    const patched = await request("editor", `/tracks/${track.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        notes: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Keep this idea" }],
          },
        ],
      }),
    });
    expect(patched.status).toBe(200);

    const undone = await request("editor", `/sessions/${session.id}/unassign`, {
      method: "POST",
      body: JSON.stringify({ revertCreatedTrackId: track.id }),
    });
    expect(undone.status).toBe(200);
    const body = (await undone.json()) as {
      session: { trackId: number | null; main: boolean };
      trackRemoved: boolean;
    };
    expect(body.trackRemoved).toBe(false);
    expect(body.session).toMatchObject({ trackId: null, main: false });
    expect((await request("viewer", `/tracks/${track.id}`)).status).toBe(200);
  });

  it("preserves the track when a lyrics note, comment, attachment, audio, collection, label, or second session was added", async () => {
    requireProject();

    // 1. Linked lyrics notebook note
    {
      const { session, track } = await createAssignedTrack("Note Added Track");
      const noteRes = await request("editor", "/notes", {
        method: "POST",
        body: JSON.stringify({
          trackId: track.id,
          body: [
            { type: "paragraph", content: [{ type: "text", text: "Verse 1" }] },
          ],
        }),
      });
      expect(noteRes.status).toBe(201);

      const undone = await request(
        "editor",
        `/sessions/${session.id}/unassign`,
        {
          method: "POST",
          body: JSON.stringify({ revertCreatedTrackId: track.id }),
        }
      );
      expect(undone.status).toBe(200);
      expect(await undone.json()).toMatchObject({
        trackRemoved: false,
        session: { trackId: null, main: false },
      });
      expect((await request("viewer", `/tracks/${track.id}`)).status).toBe(200);
    }

    // 2. Comment on track
    {
      const { session, track } = await createAssignedTrack(
        "Comment Added Track"
      );
      const commentRes = await request("editor", "/comments", {
        method: "POST",
        body: JSON.stringify({
          targetType: "track",
          targetId: track.id,
          content: "Nice drop",
        }),
      });
      expect(commentRes.status).toBe(201);

      const undone = await request(
        "editor",
        `/sessions/${session.id}/unassign`,
        {
          method: "POST",
          body: JSON.stringify({ revertCreatedTrackId: track.id }),
        }
      );
      expect(undone.status).toBe(200);
      expect((await undone.json()).trackRemoved).toBe(false);
      expect((await request("viewer", `/tracks/${track.id}`)).status).toBe(200);
    }

    // 3. Attached asset
    {
      const { session, track } = await createAssignedTrack("Asset Added Track");
      const asset = await uploadAsset("undo-guard-asset.jpeg");
      const attachRes = await request(
        "editor",
        `/tracks/${track.id}/attachments`,
        {
          method: "POST",
          body: JSON.stringify({ assetId: asset.id }),
        }
      );
      expect(attachRes.status).toBe(201);

      const undone = await request(
        "editor",
        `/sessions/${session.id}/unassign`,
        {
          method: "POST",
          body: JSON.stringify({ revertCreatedTrackId: track.id }),
        }
      );
      expect(undone.status).toBe(200);
      expect((await undone.json()).trackRemoved).toBe(false);
      expect((await request("viewer", `/tracks/${track.id}`)).status).toBe(200);
    }

    // 4. Audio version linked
    {
      const { session, track } = await createAssignedTrack("Audio Added Track");
      const wav = await uploadAsset("undo-guard-bounce.wav");
      const linkRes = await request("editor", `/tracks/${track.id}/audios`, {
        method: "POST",
        body: JSON.stringify({ assetIds: [wav.id] }),
      });
      expect(linkRes.status).toBe(201);

      const undone = await request(
        "editor",
        `/sessions/${session.id}/unassign`,
        {
          method: "POST",
          body: JSON.stringify({ revertCreatedTrackId: track.id }),
        }
      );
      expect(undone.status).toBe(200);
      expect((await undone.json()).trackRemoved).toBe(false);
      expect((await request("viewer", `/tracks/${track.id}`)).status).toBe(200);
    }

    // 5. Second session linked to the track
    {
      const { session, track } = await createAssignedTrack(
        "Second Session Track"
      );
      await mkSession({ name: "Extra Linked Session", trackId: track.id });

      const undone = await request(
        "editor",
        `/sessions/${session.id}/unassign`,
        {
          method: "POST",
          body: JSON.stringify({ revertCreatedTrackId: track.id }),
        }
      );
      expect(undone.status).toBe(200);
      expect((await undone.json()).trackRemoved).toBe(false);
      expect((await request("viewer", `/tracks/${track.id}`)).status).toBe(200);
    }

    // 6. Added to a collection
    {
      const { session, track } = await createAssignedTrack(
        "Collection Track Undo"
      );
      const collectionId = await mkCollection("Undo Guard EP");
      const addRes = await request(
        "editor",
        `/collections/${collectionId}/tracks`,
        {
          method: "POST",
          body: JSON.stringify({ trackId: track.id }),
        }
      );
      expect(addRes.status).toBe(200);

      const undone = await request(
        "editor",
        `/sessions/${session.id}/unassign`,
        {
          method: "POST",
          body: JSON.stringify({ revertCreatedTrackId: track.id }),
        }
      );
      expect(undone.status).toBe(200);
      expect((await undone.json()).trackRemoved).toBe(false);
      expect((await request("viewer", `/tracks/${track.id}`)).status).toBe(200);
    }

    // 7. Extra label added
    {
      const { session, track } = await createAssignedTrack("Label Track Undo");
      const labelRes = await request("editor", `/tracks/${track.id}/labels`, {
        method: "PUT",
        body: JSON.stringify({ names: ["Needs Vocals"] }),
      });
      expect(labelRes.status).toBe(200);

      const undone = await request(
        "editor",
        `/sessions/${session.id}/unassign`,
        {
          method: "POST",
          body: JSON.stringify({ revertCreatedTrackId: track.id }),
        }
      );
      expect(undone.status).toBe(200);
      expect((await undone.json()).trackRemoved).toBe(false);
      expect((await request("viewer", `/tracks/${track.id}`)).status).toBe(200);
    }
  });

  it("refuses to delete an unrelated or cross-project revertCreatedTrackId and handles an already-deleted track", async () => {
    requireProject();
    const { session, track } = await createAssignedTrack("Owner Session Track");
    const unrelatedTrackId = await mkTrack("Unrelated Pristine Track");

    // Reset unrelated track timestamps to identical so only the link check protects it.
    const sameInstant = new Date();
    await db
      .update(tracks)
      .set({ createdAt: sameInstant, updatedAt: sameInstant })
      .where(eq(tracks.id, unrelatedTrackId));

    const other = await throwawayProject("ForeignUnassign");
    const otherTrackRes = await requestAs(other.owner, "/tracks", {
      method: "POST",
      body: JSON.stringify({
        title: "Other Project Track",
        artists: ["A"],
        projectId: other.id,
      }),
    });
    expect(otherTrackRes.status).toBe(201);
    const otherTrack = (await otherTrackRes.json()) as { id: number };

    // Passing another project's track id unlinks session without touching the foreign track.
    const resForeign = await request(
      "editor",
      `/sessions/${session.id}/unassign`,
      {
        method: "POST",
        body: JSON.stringify({ revertCreatedTrackId: otherTrack.id }),
      }
    );
    expect(resForeign.status).toBe(200);
    expect((await resForeign.json()).trackRemoved).toBe(false);
    expect(
      (await requestAs(other.owner, `/tracks/${otherTrack.id}`)).status
    ).toBe(200);

    // Re-assign and pass an unrelated track in the same project.
    await request("editor", `/sessions/${session.id}/assign`, {
      method: "POST",
      body: JSON.stringify({ trackId: track.id }),
    });
    const resUnrelated = await request(
      "editor",
      `/sessions/${session.id}/unassign`,
      {
        method: "POST",
        body: JSON.stringify({ revertCreatedTrackId: unrelatedTrackId }),
      }
    );
    expect(resUnrelated.status).toBe(200);
    expect((await resUnrelated.json()).trackRemoved).toBe(false);
    expect(
      (await request("viewer", `/tracks/${unrelatedTrackId}`)).status
    ).toBe(200);

    // Undo after track was already manually deleted answers 200 with trackRemoved: false.
    expect(
      (await request("owner", `/tracks/${track.id}`, { method: "DELETE" }))
        .status
    ).toBe(204);
    const resGone = await request(
      "editor",
      `/sessions/${session.id}/unassign`,
      {
        method: "POST",
        body: JSON.stringify({ revertCreatedTrackId: track.id }),
      }
    );
    expect(resGone.status).toBe(200);
    expect(await resGone.json()).toMatchObject({
      trackRemoved: false,
      session: { id: session.id, trackId: null, main: false },
    });
  });
});

describe("assign/unassign authorization", () => {
  it("gates POST /sessions/:id/assign and POST /sessions/:id/unassign to project editors", async () => {
    requireProject();
    const trackId = await mkTrack("Auth Gate Track");
    const session = await mkSession({ name: "Auth Gate Session" });

    await expectAccess(
      "POST",
      `/sessions/${session.id}/assign`,
      { viewer: 403, editor: 200 },
      { trackId }
    );

    await expectAccess(
      "POST",
      `/sessions/${session.id}/unassign`,
      { viewer: 403, editor: 200 },
      {}
    );
  });
});
