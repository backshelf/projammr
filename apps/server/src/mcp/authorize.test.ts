import { isInsufficientScopeError } from "better-auth/oauth2";
import { describe, expect, it } from "bun:test";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { setupSuite } from "../test/fixtures.js";
import type { Actor } from "./actor.js";
import {
  requireEntity,
  requireProject,
  requireScope,
  toolFailure,
} from "./authorize.js";

const suite = setupSuite("MCP authorize");
const { viewer, editor, mkTrack } = suite;

function actorFor(
  userId: string,
  scopes: Iterable<
    Actor["scopes"] extends ReadonlySet<infer S> ? S : never
  > = []
): Actor {
  return {
    id: userId,
    name: "",
    scopes: new Set(scopes),
    user: {} as Actor["user"],
  };
}

describe("MCP authorization gates", () => {
  it("enforces project role minimums and answers 404 for unknown entities without leaking existence", async () => {
    suite.requireProject();
    expect(
      await requireProject(actorFor(editor.userId), suite.projectId, "editor")
    ).toEqual({ projectId: suite.projectId, role: "editor" });

    await expect(
      requireProject(actorFor(viewer.userId), suite.projectId, "editor")
    ).rejects.toMatchObject({
      status: 403,
      message: "Requires project role: editor",
    });

    const trackId = await mkTrack("MCP authorize track");
    expect(
      (await requireEntity(actorFor(editor.userId), "track", trackId, "viewer"))
        .projectId
    ).toBe(suite.projectId);
    await expect(
      requireEntity(actorFor(editor.userId), "track", 999_999_999, "viewer")
    ).rejects.toMatchObject({ status: 404 });
  });

  it("enforces OAuth scopes via requireScope", () => {
    expect(() => requireScope(actorFor("u", ["write"]), "write")).not.toThrow();
    try {
      requireScope(actorFor("u", ["read"]), "write");
      throw new Error("expected requireScope to throw");
    } catch (err) {
      expect(isInsufficientScopeError(err)).toBe(true);
    }
  });

  it("maps HTTPException and ZodError in toolFailure and rethrows unexpected errors", () => {
    expect(
      toolFailure(
        new HTTPException(403, { message: "Requires project role: editor" })
      )
    ).toEqual({ status: 403, message: "Requires project role: editor" });

    const parsed = z.object({ title: z.string() }).safeParse({ title: 1 });
    if (parsed.success) throw new Error("expected failure");
    expect(toolFailure(parsed.error)).toMatchObject({
      status: 400,
      message: expect.stringContaining("title"),
    });

    const bug = new Error("unexpected");
    expect(() => toolFailure(bug)).toThrow(bug);
  });
});
