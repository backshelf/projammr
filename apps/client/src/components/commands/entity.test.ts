import {
  ENTITY_COMMANDS,
  type EntitySurface,
} from "@/components/commands/entity";
import type {
  ActionContext,
  CommandContext,
} from "@/components/commands/types";
import { describe, expect, it, mock } from "bun:test";

function makeContext(
  surface: Partial<EntitySurface>,
  push: () => void = () => {}
): CommandContext<EntitySurface> {
  return {
    router: { push } as unknown as ActionContext["router"],
    count: 1,
    surface: {
      previousHref: null,
      nextHref: null,
      handler: () => undefined,
      ...surface,
    },
  } as unknown as CommandContext<EntitySurface>;
}

const command = (id: string) => {
  const found = ENTITY_COMMANDS.find((c) => c.id === id)!;
  return found as unknown as {
    when(ctx: CommandContext<EntitySurface>): boolean;
    run(ctx: CommandContext<EntitySurface>): void;
  };
};

describe("ENTITY_COMMANDS", () => {
  it("gates and dispatches each control command to its own registered handler", () => {
    const controls = [
      ["rename-track", "rename"],
      ["comment-on-audio", "comment"],
      ["upload-audio", "upload"],
      ["delete-track", "delete"],
      ["toggle-track-studio", "studio"],
    ] as const;

    for (const [id, name] of controls) {
      const handler = mock();
      const other = mock();
      expect(command(id).when(makeContext({}))).toBe(false);

      const ctx = makeContext({
        handler: (n) => (n === name ? handler : other),
      });
      expect(command(id).when(ctx)).toBe(true);
      command(id).run(ctx);
      expect(handler).toHaveBeenCalledTimes(1);
      expect(other).not.toHaveBeenCalled();
    }

    const studio = ENTITY_COMMANDS.find((c) => c.id === "toggle-track-studio");
    expect(studio?.keys).toEqual(["w"]);
    expect(studio?.alsoIn).toEqual(["track-studio"]);
  });

  it("gates and navigates running-order neighbours and stays silent at ends", () => {
    const surface = {
      previousHref: "/project/1/collection/2/track/4",
      nextHref: "/project/1/collection/2/track/6",
    };

    const push = mock();
    const middle = makeContext(surface, push);
    expect(command("previous-track").when(middle)).toBe(true);
    expect(command("next-track").when(middle)).toBe(true);
    command("previous-track").run(middle);
    command("next-track").run(middle);
    expect(push.mock.calls).toEqual([
      [surface.previousHref],
      [surface.nextHref],
    ]);

    expect(
      command("previous-track").when(
        makeContext({ nextHref: surface.nextHref })
      )
    ).toBe(false);
    expect(
      command("next-track").when(
        makeContext({ previousHref: surface.previousHref })
      )
    ).toBe(false);

    push.mockClear();
    const alone = makeContext({}, push);
    expect(command("previous-track").when(alone)).toBe(false);
    expect(command("next-track").when(alone)).toBe(false);
    command("previous-track").run(alone);
    command("next-track").run(alone);
    expect(push).not.toHaveBeenCalled();
  });

  it("seeds the palette prefix for status, priority, and labels", () => {
    const paletteCommands = [
      ["set-status", "status "],
      ["set-priority", "priority "],
      ["set-labels", "label "],
    ] as const;

    for (const [id, seed] of paletteCommands) {
      const openWith = mock();
      const ctx = {
        ...makeContext({}),
        canEdit: true,
        projectId: 1,
        route: { kind: "track" },
        palette: { openWith },
      } as unknown as CommandContext<EntitySurface>;

      command(id).run(ctx);
      expect(openWith).toHaveBeenCalledWith(seed);
    }
  });

  it("offers status, priority, and label commands only to editors on a track page", () => {
    const ids = ["set-status", "set-priority", "set-labels"] as const;
    const makeTrackCtx = (over: Partial<ActionContext> = {}) =>
      ({
        ...makeContext({}),
        canEdit: true,
        projectId: 1,
        route: { kind: "track" },
        ...over,
      }) as unknown as CommandContext<EntitySurface>;

    for (const id of ids) {
      expect(command(id).when(makeTrackCtx())).toBe(true);
      expect(command(id).when(makeTrackCtx({ canEdit: false }))).toBe(false);
      expect(
        command(id).when(makeTrackCtx({ route: { kind: "home" } as never }))
      ).toBe(false);
      expect(command(id).when(makeTrackCtx({ projectId: null }))).toBe(false);
    }
  });
});
