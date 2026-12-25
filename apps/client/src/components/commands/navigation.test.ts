import { describe, expect, it, mock } from "bun:test";
import { NAVIGATION_COMMANDS } from "@/components/commands/navigation";
import type {
  ActionContext,
  CommandContext,
} from "@/components/commands/types";

function makeContext(overrides: Partial<ActionContext> = {}): CommandContext {
  return {
    router: { push: mock() } as unknown as ActionContext["router"],
    projectId: null,
    route: { kind: "not-found" },
    ...overrides,
    count: 1,
    repeatLast: () => {},
    surface: undefined,
  } as unknown as CommandContext;
}

const command = (id: string) => NAVIGATION_COMMANDS.find((c) => c.id === id)!;

describe("NAVIGATION_COMMANDS", () => {
  it("gates project routes on an active project and pushes their hrefs", () => {
    const projectRoutes = [
      ["go-to-project", "/project/7"],
      ["go-to-collections", "/project/7/collection/all"],
      ["go-to-tracks", "/project/7/track/all"],
      ["go-to-sessions", "/project/7/session/all"],
      ["go-to-archived-tracks", "/project/7/track/archived"],
      ["go-to-samples", "/project/7/samples"],
      ["go-to-plugins", "/project/7/plugins"],
      ["go-to-repositories", "/project/7/repos"],
      ["go-to-trash", "/project/7/trash"],
      ["new-track", "/project/7/track/new"],
      ["new-collection", "/project/7/collection/new"],
      ["new-session", "/project/7/session/new"],
      ["go-to-project-settings", "/settings/project/7"],
      ["go-to-members", "/settings/project/7/members"],
      ["invite-someone", "/settings/project/7/members"],
      ["go-to-statuses", "/settings/project/7/statuses"],
      ["go-to-labels", "/settings/project/7/labels"],
    ] as const;

    for (const [id, href] of projectRoutes) {
      const outside = makeContext({ projectId: null });
      expect(command(id).when!(outside)).toBe(false);
      command(id).run(outside);
      expect(outside.router.push).not.toHaveBeenCalled();

      const inside = makeContext({
        projectId: 7,
        route: { kind: "project" },
        canEdit: true,
      });
      expect(command(id).when!(inside)).toBe(true);
      command(id).run(inside);
      expect(inside.router.push).toHaveBeenCalledWith(href);
    }
  });

  it("hides project create commands (new-track, new-collection, new-session) from read-only viewers", () => {
    const viewer = makeContext({
      projectId: 7,
      route: { kind: "project" },
      canEdit: false,
    });
    for (const id of [
      "new-track",
      "new-collection",
      "new-session",
      "go-to-trash",
    ]) {
      expect(command(id).when!(viewer)).toBe(false);
    }
    expect(command("go-to-tracks").when!(viewer)).toBe(true);
    expect(command("go-to-repositories").when!(viewer)).toBe(true);
  });

  it("keeps the places that need no project available outside a project", () => {
    const globalRoutes = [
      ["go-to-settings", "/settings/personal"],
      ["go-to-notebook", "/notes"],
      ["go-to-deleted-notes", "/notes/trash"],
      ["new-note", "/notes/new"],
      ["new-project", "/project/new"],
      ["go-to-projects", "/projects"],
      ["go-to-machines", "/settings/devices"],
      ["go-to-connect-dit", "/device"],
      ["go-to-account", "/settings/personal/account"],
    ] as const;

    for (const [id, href] of globalRoutes) {
      expect(command(id).when).toBeUndefined();
      const ctx = makeContext({ projectId: null });
      command(id).run(ctx);
      expect(ctx.router.push).toHaveBeenCalledWith(href);
    }
  });
});
