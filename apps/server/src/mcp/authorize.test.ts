import { isInsufficientScopeError } from "better-auth/oauth2";
import { describe, expect, it } from "bun:test";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { projectScope } from "../db/queries/authorization.js";
import { setupSuite } from "../test/fixtures.js";
import type { Actor } from "./actor.js";
import {
  requireEntity,
  requireProject,
  requireScope,
  toolFailure,
} from "./authorize.js";
import { defineTool } from "./spec.js";

const suite = setupSuite("MCP authorize");
const { viewer, editor, outsider, mkTrack } = suite;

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

  it("enforces declarative project, entity, resolved, and actor policies in defineTool before invoking run", async () => {
    suite.requireProject();
    const trackId = await mkTrack("Declarative auth track");

    let projectRan = 0;
    const projectTool = defineTool({
      name: "test_project_tool",
      title: "Test project tool",
      description: "Project-gated fixture.",
      scope: "write",
      auth: {
        kind: "project",
        role: "editor",
        projectId: ({ projectId }) => projectId,
      },
      input: z.object({ projectId: z.number().int() }),
      output: z.object({ projectId: z.number(), role: z.string() }),
      run: async (_actor, _input, gate) => {
        projectRan++;
        return gate;
      },
    });

    await expect(
      projectTool.run(actorFor(outsider.userId, ["write"]), {
        projectId: suite.projectId,
      })
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      projectTool.run(actorFor(viewer.userId, ["write"]), {
        projectId: suite.projectId,
      })
    ).rejects.toMatchObject({ status: 403 });
    expect(projectRan).toBe(0);

    expect(
      await projectTool.run(actorFor(editor.userId, ["write"]), {
        projectId: suite.projectId,
      })
    ).toEqual({ projectId: suite.projectId, role: "editor" });
    expect(projectRan).toBe(1);

    let entityRan = 0;
    const entityTool = defineTool({
      name: "test_entity_tool",
      title: "Test entity tool",
      description: "Entity-gated fixture.",
      scope: "read",
      auth: {
        kind: "entity",
        entity: "track",
        role: "viewer",
        id: ({ id }) => id,
      },
      input: z.object({ id: z.number().int() }),
      output: z.object({ projectId: z.number(), role: z.string() }),
      run: async (_actor, _input, gate) => {
        entityRan++;
        return gate;
      },
    });

    await expect(
      entityTool.run(actorFor(outsider.userId, ["read"]), { id: trackId })
    ).rejects.toMatchObject({ status: 404 });
    expect(entityRan).toBe(0);
    expect(
      await entityTool.run(actorFor(viewer.userId, ["read"]), { id: trackId })
    ).toEqual({ projectId: suite.projectId, role: "viewer" });
    expect(entityRan).toBe(1);

    let resolvedRan = 0;
    const resolvedTool = defineTool({
      name: "test_resolved_tool",
      title: "Test resolved tool",
      description: "Resolved-scope fixture.",
      scope: "write",
      auth: {
        kind: "resolved",
        label: "item",
        role: "editor",
        resolve: ({ targetProjectId }) => projectScope(targetProjectId),
      },
      input: z.object({ targetProjectId: z.number().int().nullable() }),
      output: z.object({ projectId: z.number() }),
      run: async (_actor, _input, gate) => {
        resolvedRan++;
        return { projectId: gate.projectId };
      },
    });

    await expect(
      resolvedTool.run(actorFor(editor.userId, ["write"]), {
        targetProjectId: null,
      })
    ).rejects.toMatchObject({ status: 404, message: "item not found" });
    await expect(
      resolvedTool.run(actorFor(viewer.userId, ["write"]), {
        targetProjectId: suite.projectId,
      })
    ).rejects.toMatchObject({ status: 403 });
    expect(resolvedRan).toBe(0);
    expect(
      await resolvedTool.run(actorFor(editor.userId, ["write"]), {
        targetProjectId: suite.projectId,
      })
    ).toEqual({ projectId: suite.projectId });
    expect(resolvedRan).toBe(1);

    let actorRan = 0;
    const actorTool = defineTool({
      name: "test_actor_tool",
      title: "Test actor tool",
      description: "Actor-scoped fixture.",
      scope: "read",
      auth: { kind: "actor" },
      input: z.object({}),
      output: z.object({ actorId: z.string() }),
      run: async (actor) => {
        actorRan++;
        return { actorId: actor.id };
      },
    });

    await expect(
      actorTool.run(actorFor("", ["read"]), {})
    ).rejects.toMatchObject({ status: 401 });
    expect(actorRan).toBe(0);
    expect(await actorTool.run(actorFor(viewer.userId, ["read"]), {})).toEqual({
      actorId: viewer.userId,
    });
    expect(actorRan).toBe(1);
  });
});
