import { describe, expect, it, mock } from "bun:test";
import type { CommentBackend } from "@/components/comments/comment-backend";
import {
  commentStoreKey,
  createCommentStore,
} from "@/components/comments/comment-store";
import type { ActionError, CommentWithReplies } from "@workspace/api/api";

const makeComment = (
  id: number,
  content = `comment ${id}`
): CommentWithReplies =>
  ({
    id,
    content,
    targetType: "track_audio",
    targetId: 10,
    parentId: null,
    positionMs: 12_000,
    createdAt: "2026-10-01T10:00:00.000Z",
    resolvedAt: null,
    resolvedBy: null,
    resolver: null,
    user: { id: "u1", name: "Ada" },
    viewerCan: { amend: false, resolve: true },
    replies: [],
  }) as unknown as CommentWithReplies;

const makeBackend = (
  list: CommentBackend["list"],
  scopeKey?: string
): CommentBackend => ({
  scopeKey,
  list,
  create: mock(),
  update: mock(),
  remove: mock(),
});

describe("commentStoreKey", () => {
  it("isolates keys by backend scope and trackAudioId", () => {
    const project = makeBackend(mock(), "project");
    const shareA = makeBackend(mock(), "share:tokA:u1");
    const shareAnon = makeBackend(mock(), "share:tokA:anon");
    const shareB = makeBackend(mock(), "share:tokB:u1");

    expect(commentStoreKey(project, 42)).toBe("project:42");
    expect(commentStoreKey(shareA, 42)).toBe("share:tokA:u1:42");
    expect(commentStoreKey(shareAnon, 42)).toBe("share:tokA:anon:42");
    expect(commentStoreKey(shareB, 42)).toBe("share:tokB:u1:42");
    expect(commentStoreKey(project, 42)).not.toBe(commentStoreKey(shareA, 42));
  });
});

describe("createCommentStore", () => {
  it("transitions idle -> loading -> ready and deduplicates concurrent in-flight loads", async () => {
    let resolveList!: (value: CommentWithReplies[]) => void;
    const list = mock(
      () =>
        new Promise<CommentWithReplies[]>((resolve) => {
          resolveList = resolve;
        })
    );
    const backend = makeBackend(list, "project");
    const store = createCommentStore();
    const key = commentStoreKey(backend, 10);

    expect(store.getSnapshot(key).status).toBe("idle");

    const p1 = store.load(key, 10, backend);
    const p2 = store.load(key, 10, backend);

    expect(list).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot(key)).toEqual({
      status: "loading",
      comments: [],
      error: null,
    });

    const rows = [makeComment(1)];
    resolveList(rows);
    await Promise.all([p1, p2]);

    expect(store.getSnapshot(key)).toEqual({
      status: "ready",
      comments: rows,
      error: null,
    });
  });

  it("preserves ActionError and catches unexpected rejections, then recovers on reload", async () => {
    const errResult: ActionError = { error: "Database unreachable" };
    let attempt = 0;
    const list = mock(async () => {
      attempt += 1;
      if (attempt === 1) return errResult;
      if (attempt === 2) throw new Error("Network down");
      return [makeComment(7, "Recovered")];
    });
    const backend = makeBackend(list, "project");
    const store = createCommentStore();
    const key = commentStoreKey(backend, 10);

    await store.load(key, 10, backend);
    expect(store.getSnapshot(key)).toEqual({
      status: "error",
      comments: [],
      error: errResult,
    });

    await store.reload(key, 10, backend);
    expect(store.getSnapshot(key)).toEqual({
      status: "error",
      comments: [],
      error: { error: "Network down" },
    });

    await store.reload(key, 10, backend);
    expect(store.getSnapshot(key).status).toBe("ready");
    expect(store.getSnapshot(key).comments).toHaveLength(1);
    expect(store.getSnapshot(key).error).toBeNull();
  });

  it("drops stale responses when a newer reload supersedes an in-flight request", async () => {
    let resolveFirst!: (value: CommentWithReplies[]) => void;
    let resolveSecond!: (value: CommentWithReplies[]) => void;
    let call = 0;
    const list = mock(
      () =>
        new Promise<CommentWithReplies[]>((resolve) => {
          call += 1;
          if (call === 1) resolveFirst = resolve;
          else resolveSecond = resolve;
        })
    );
    const backend = makeBackend(list, "project");
    const store = createCommentStore();
    const key = commentStoreKey(backend, 10);

    const first = store.load(key, 10, backend);
    const second = store.reload(key, 10, backend);

    resolveSecond([makeComment(2, "Fresh")]);
    await second;
    expect(store.getSnapshot(key).comments[0]?.content).toBe("Fresh");

    // Stale first response resolves after the newer reload; it must be ignored.
    resolveFirst([makeComment(1, "Stale")]);
    await first;
    expect(store.getSnapshot(key).comments[0]?.content).toBe("Fresh");
  });

  it("reads an expired thread again at once while it is shown, and otherwise when next asked for", async () => {
    let name = "First";
    const list = mock(async () => [makeComment(1, name)]);
    const backend = makeBackend(list, "project");
    const store = createCommentStore();
    const key = commentStoreKey(backend, 10);

    await store.load(key, 10, backend);
    name = "Second";
    store.expire(key, 10, backend);
    expect(list).toHaveBeenCalledTimes(1);
    await store.load(key, 10, backend);
    expect(store.getSnapshot(key).comments[0]?.content).toBe("Second");

    const leave = store.subscribe(key, mock());
    name = "Third";
    store.expire(key, 10, backend);
    expect(list).toHaveBeenCalledTimes(3);
    await store.load(key, 10, backend);
    expect(store.getSnapshot(key).comments[0]?.content).toBe("Third");

    // Left, a thread may have moved on by the time somebody comes back to it.
    leave();
    name = "Fourth";
    await store.load(key, 10, backend);
    expect(store.getSnapshot(key).comments[0]?.content).toBe("Fourth");
  });

  it("broadcasts updates to all subscribers for the same key and isolates other scopes", async () => {
    const projectListenerA = mock();
    const projectListenerB = mock();
    const shareListener = mock();

    const projectBackend = makeBackend(
      mock(async () => [makeComment(1, "Project note")]),
      "project"
    );
    const shareBackend = makeBackend(
      mock(async () => [makeComment(2, "Share note")]),
      "share:tok1:anon"
    );

    const store = createCommentStore();
    const projectKey = commentStoreKey(projectBackend, 10);
    const shareKey = commentStoreKey(shareBackend, 10);

    const unsubA = store.subscribe(projectKey, projectListenerA);
    const unsubB = store.subscribe(projectKey, projectListenerB);
    const unsubShare = store.subscribe(shareKey, shareListener);

    await store.load(projectKey, 10, projectBackend);

    expect(projectListenerA).toHaveBeenCalled();
    expect(projectListenerB).toHaveBeenCalled();
    expect(shareListener).not.toHaveBeenCalled();
    expect(store.getSnapshot(shareKey).status).toBe("idle");

    unsubA();
    unsubB();
    unsubShare();
  });
});
