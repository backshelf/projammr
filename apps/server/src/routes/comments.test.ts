import { describe, expect, it } from "bun:test";
import { resolveComment } from "../db/queries/comments.js";
import { setupSuite } from "../test/fixtures.js";

const suite = setupSuite("Comments");
const { owner, requireProject, request, expectAccess, mkTrack, uploadAsset } =
  suite;

describe("comments", () => {
  it("creates, reads, updates, and deletes a comment on a track", async () => {
    requireProject();
    const trackId = await mkTrack("Commented Track");

    const created = await request("owner", "/comments", {
      method: "POST",
      body: JSON.stringify({
        targetType: "track",
        targetId: trackId,
        content: "First comment",
      }),
    });
    expect(created.status).toBe(201);
    const comment = await created.json();
    expect(comment.content).toBe("First comment");

    const reply = await request("owner", "/comments", {
      method: "POST",
      body: JSON.stringify({
        targetType: "track",
        targetId: trackId,
        content: "A reply",
        parentId: comment.id,
      }),
    });
    expect(reply.status).toBe(201);

    const list = await request("viewer", `/comments/track/${trackId}`);
    expect(list.status).toBe(200);
    const threads = (await list.json()) as {
      id: number;
      replies: { id: number }[];
    }[];
    const thread = threads.find((t) => t.id === comment.id)!;
    expect(thread.replies).toHaveLength(1);

    const patched = await request("owner", `/comments/${comment.id}`, {
      method: "PATCH",
      body: JSON.stringify({ content: "Edited comment" }),
    });
    expect(patched.status).toBe(200);
    expect((await patched.json()).content).toBe("Edited comment");

    const deleted = await request("owner", `/comments/${comment.id}`, {
      method: "DELETE",
    });
    expect(deleted.status).toBe(204);
    expect(await deleted.text()).toBe("");
  });

  it("reports what the viewer may do with each comment in the thread", async () => {
    requireProject();
    const trackId = await mkTrack("Viewer Can Track");
    const post = async (
      caller: "owner" | "editor" | "viewer",
      content: string,
      parentId?: number
    ) => {
      const res = await request(caller, "/comments", {
        method: "POST",
        body: JSON.stringify({
          targetType: "track",
          targetId: trackId,
          content,
          parentId,
        }),
      });
      expect(res.status).toBe(201);
      return (await res.json()) as {
        id: number;
        resolver: unknown;
        viewerCan: { amend: boolean; resolve: boolean };
      };
    };

    const byViewer = await post("viewer", "A viewer's note");
    const byOwner = await post("owner", "The owner's note");
    const ownerReply = await post("owner", "The owner replies", byViewer.id);

    // A write answers with the flags for the person who made it.
    expect(byViewer.resolver).toBeNull();
    expect(byViewer.viewerCan).toEqual({ amend: true, resolve: true });

    type Thread = {
      id: number;
      resolver: unknown;
      viewerCan: { amend: boolean; resolve: boolean };
      replies: Thread[];
    };
    const read = async (caller: "owner" | "editor" | "viewer") => {
      const res = await request(caller, `/comments/track/${trackId}`);
      expect(res.status).toBe(200);
      const threads = (await res.json()) as Thread[];
      return {
        viewer: threads.find((t) => t.id === byViewer.id)!,
        owner: threads.find((t) => t.id === byOwner.id)!,
      };
    };

    const asViewer = await read("viewer");
    expect(asViewer.viewer.resolver).toBeNull();
    expect(asViewer.viewer.viewerCan).toEqual({ amend: true, resolve: true });
    expect(asViewer.owner.viewerCan).toEqual({ amend: false, resolve: false });

    // An owner who is not the author may resolve, not amend.
    const asOwner = await read("owner");
    expect(asOwner.viewer.viewerCan).toEqual({ amend: false, resolve: true });
    expect(asOwner.owner.viewerCan).toEqual({ amend: true, resolve: true });

    const asEditor = await read("editor");
    expect(asEditor.viewer.viewerCan).toEqual({ amend: false, resolve: true });

    // A reply is never resolved on its own, even by its own author, who may still amend it.
    const reply = asOwner.viewer.replies.find((r) => r.id === ownerReply.id)!;
    expect(reply.resolver).toBeNull();
    expect(reply.viewerCan).toEqual({ amend: true, resolve: false });
    expect(asViewer.viewer.replies[0]!.viewerCan).toEqual({
      amend: false,
      resolve: false,
    });
  });

  it("refuses resolve state in a comment's create or edit body", async () => {
    requireProject();
    const trackId = await mkTrack("Resolve Fields Track");

    for (const extra of [
      { resolvedAt: new Date().toISOString() },
      { resolvedBy: owner.userId },
    ]) {
      const created = await request("owner", "/comments", {
        method: "POST",
        body: JSON.stringify({
          targetType: "track",
          targetId: trackId,
          content: "Resolved on arrival",
          ...extra,
        }),
      });
      // The field is not in the body schema, so it is dropped, not stored.
      expect(created.status).toBe(201);
      const body = await created.json();
      expect(body.resolvedAt).toBeNull();
      expect(body.resolvedBy).toBeNull();
    }

    const created = await request("owner", "/comments", {
      method: "POST",
      body: JSON.stringify({
        targetType: "track",
        targetId: trackId,
        content: "Open",
      }),
    });
    const comment = await created.json();
    const patched = await request("owner", `/comments/${comment.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        content: "Still open",
        resolvedAt: new Date().toISOString(),
      }),
    });
    expect(patched.status).toBe(200);
    expect((await patched.json()).resolvedAt).toBeNull();
  });

  it("keeps email addresses out of a comment thread", async () => {
    requireProject();
    const trackId = await mkTrack("Private Comment Track");

    const created = await request("owner", "/comments", {
      method: "POST",
      body: JSON.stringify({
        targetType: "track",
        targetId: trackId,
        content: "Root",
      }),
    });
    expect(created.status).toBe(201);
    const comment = await created.json();
    expect(comment.user).not.toHaveProperty("email");

    const reply = await request("editor", "/comments", {
      method: "POST",
      body: JSON.stringify({
        targetType: "track",
        targetId: trackId,
        content: "Reply",
        parentId: comment.id,
      }),
    });
    expect(reply.status).toBe(201);

    const list = await request("viewer", `/comments/track/${trackId}`);
    expect(list.status).toBe(200);
    const threads = (await list.json()) as {
      id: number;
      user: Record<string, unknown>;
      replies: { user: Record<string, unknown> }[];
    }[];
    const thread = threads.find((t) => t.id === comment.id)!;
    expect(thread.user).not.toHaveProperty("email");
    expect(thread.user.name).toBe(owner.name);
    expect(thread.replies).toHaveLength(1);
    expect(thread.replies[0]!.user).not.toHaveProperty("email");

    const patched = await request("owner", `/comments/${comment.id}`, {
      method: "PATCH",
      body: JSON.stringify({ content: "Edited" }),
    });
    expect(patched.status).toBe(200);
    expect((await patched.json()).user).not.toHaveProperty("email");
  });

  it("orders audio comments with the un-positioned ones first", async () => {
    requireProject();
    const trackId = await mkTrack("Ordered Comments Track");
    const asset = await uploadAsset("ordered-comments.wav");

    const linked = await request("owner", `/tracks/${trackId}/audios`, {
      method: "POST",
      body: JSON.stringify({ assetIds: [asset.id] }),
    });
    expect(linked.status).toBe(201);
    const audioId = ((await linked.json()) as { audios: { id: number }[] })
      .audios[0]!.id;

    // Posted deliberately out of order, and general-before-general in creation
    // order so the createdAt tie-break is exercised too.
    const posted = [
      { content: "marker late", positionMs: 5000 },
      { content: "general first", positionMs: null },
      { content: "marker early", positionMs: 1000 },
      { content: "general second", positionMs: null },
    ];
    for (const body of posted) {
      const res = await request("owner", "/comments", {
        method: "POST",
        body: JSON.stringify({
          targetType: "track_audio",
          targetId: audioId,
          ...body,
        }),
      });
      expect(res.status).toBe(201);
    }

    const list = await request("viewer", `/comments/track_audio/${audioId}`);
    expect(list.status).toBe(200);
    const threads = (await list.json()) as {
      content: string;
      positionMs: number | null;
    }[];
    expect(threads.map((t) => t.content)).toEqual([
      "general first",
      "general second",
      "marker early",
      "marker late",
    ]);
  });

  it("gates comments by membership and restricts edit/delete strictly to the author", async () => {
    requireProject();
    const trackId = await mkTrack("Ownership Track");

    await expectAccess("GET", `/comments/track/${trackId}`, { viewer: 200 });
    await expectAccess(
      "POST",
      "/comments",
      { viewer: 201, editor: 201 },
      { targetType: "track", targetId: trackId, content: "Gated" }
    );

    const ownerComment = await (
      await request("owner", "/comments", {
        method: "POST",
        body: JSON.stringify({
          targetType: "track",
          targetId: trackId,
          content: "Owner's words",
        }),
      })
    ).json();

    for (const role of ["editor", "viewer"] as const) {
      expect(
        (
          await request(role, `/comments/${ownerComment.id}`, {
            method: "PATCH",
            body: JSON.stringify({ content: "Not mine" }),
          })
        ).status
      ).toBe(403);
      expect(
        (
          await request(role, `/comments/${ownerComment.id}`, {
            method: "DELETE",
          })
        ).status
      ).toBe(403);
    }

    // A viewer can edit and delete their own comment.
    const viewerComment = await (
      await request("viewer", "/comments", {
        method: "POST",
        body: JSON.stringify({
          targetType: "track",
          targetId: trackId,
          content: "A viewer's thought",
        }),
      })
    ).json();
    expect(
      (
        await request("viewer", `/comments/${viewerComment.id}`, {
          method: "PATCH",
          body: JSON.stringify({ content: "A better thought" }),
        })
      ).status
    ).toBe(200);
    expect(
      (
        await request("viewer", `/comments/${viewerComment.id}`, {
          method: "DELETE",
        })
      ).status
    ).toBe(204);
  });

  describe("resolve", () => {
    type Caller = "owner" | "editor" | "viewer";
    type Resolvable = {
      id: number;
      resolvedAt: string | null;
      resolvedBy: string | null;
      updatedAt: string;
      resolver: { id: string } | null;
      viewerCan: { amend: boolean; resolve: boolean };
    };

    async function post(
      caller: Caller,
      trackId: number,
      content: string,
      parentId?: number
    ) {
      const res = await request(caller, "/comments", {
        method: "POST",
        body: JSON.stringify({
          targetType: "track",
          targetId: trackId,
          content,
          parentId,
        }),
      });
      expect(res.status).toBe(201);
      return (await res.json()) as Resolvable;
    }

    const resolve = (caller: Caller, id: number, method = "POST") =>
      request(caller, `/comments/${id}/resolve`, { method });

    it("enforces author-or-editor resolve rights, refuses replies with 400, and hides foreign comments with 404", async () => {
      requireProject();
      const trackId = await mkTrack("Resolve Auth");
      const viewerOwn = await post("viewer", trackId, "Mine");
      const ownerOwn = await post("owner", trackId, "Owner's");
      const reply = await post("owner", trackId, "Reply", ownerOwn.id);

      // Viewer resolves own comment; editor resolves another member's.
      const ownRes = (await (
        await resolve("viewer", viewerOwn.id)
      ).json()) as Resolvable;
      expect(ownRes.resolver?.id).toBe(suite.viewer.userId);

      await expectAccess("POST", `/comments/${ownerOwn.id}/resolve`, {
        viewer: 403,
        editor: 200,
      });
      await expectAccess("DELETE", `/comments/${ownerOwn.id}/resolve`, {
        viewer: 403,
        editor: 200,
      });

      // Replies 400 before checking caller rights.
      for (const caller of ["owner", "viewer"] as const) {
        expect((await resolve(caller, reply.id)).status).toBe(400);
        expect((await resolve(caller, reply.id, "DELETE")).status).toBe(400);
      }

      // Foreign project and missing id both 404.
      const other = await suite.throwawayProject("Resolve Foreign");
      const foreignTrack = await (
        await suite.requestAs(other.owner, "/tracks", {
          method: "POST",
          body: JSON.stringify({
            title: "Foreign Track",
            artists: ["A"],
            projectId: other.id,
          }),
        })
      ).json();
      const foreignComment = await (
        await suite.requestAs(other.owner, "/comments", {
          method: "POST",
          body: JSON.stringify({
            targetType: "track",
            targetId: foreignTrack.id,
            content: "Elsewhere",
          }),
        })
      ).json();
      expect((await resolve("owner", foreignComment.id)).status).toBe(404);
      expect((await resolve("owner", 2_000_000_000)).status).toBe(404);
    });

    it("resolves idempotently, reopens cleanly, updates thread state, and logs activity only on transitions", async () => {
      requireProject();
      const trackId = await mkTrack("Resolve Transitions");
      const comment = await post("viewer", trackId, "x");

      const commentActions = async () =>
        (
          (await (
            await request(
              "owner",
              `/projects/${suite.projectId}/activity?entityType=track&entityId=${trackId}`
            )
          ).json()) as { action: string; commentId: number | null }[]
        )
          .filter((r) => r.commentId === comment.id)
          .map((r) => r.action);

      // Reopen on an already-open comment is a no-op with no activity.
      expect((await resolve("owner", comment.id, "DELETE")).status).toBe(200);
      expect(await commentActions()).toEqual(["commented"]);

      const first = (await (
        await resolve("owner", comment.id)
      ).json()) as Resolvable;
      const second = (await (
        await resolve("editor", comment.id)
      ).json()) as Resolvable;
      expect(second.resolvedAt).toBe(first.resolvedAt);
      expect(second.resolver?.id).toBe(suite.owner.userId);
      expect(
        (await commentActions()).filter((a) => a === "resolved")
      ).toHaveLength(1);

      const threadResolved = (
        (await (
          await request("editor", `/comments/track/${trackId}`)
        ).json()) as Resolvable[]
      ).find((t) => t.id === comment.id)!;
      expect(threadResolved.resolver?.id).toBe(suite.owner.userId);

      const reopened = (await (
        await resolve("editor", comment.id, "DELETE")
      ).json()) as Resolvable;
      expect(reopened.resolvedAt).toBeNull();
      expect(reopened.resolver).toBeNull();
      expect(
        (await commentActions()).filter((a) => a === "reopened")
      ).toHaveLength(1);
    });

    it("reports a change for exactly one of two concurrent resolves", async () => {
      requireProject();
      const comment = await post("viewer", await mkTrack("Resolve Race"), "x");
      const actor = { userId: suite.owner.userId, role: "owner" as const };

      const results = await Promise.all([
        resolveComment(comment.id, actor),
        resolveComment(comment.id, actor),
      ]);
      expect(results.filter((r) => r.changed)).toHaveLength(1);
      expect(results[0].comment.resolvedAt).not.toBeNull();
    });
  });
});
