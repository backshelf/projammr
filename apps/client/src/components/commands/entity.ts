import { defineCommands, defineScope } from "@/components/commands/define";
import type { CommandContext } from "@/components/commands/types";
import type { TrackStudioActions } from "@/components/track/track-studio-bridge";
import { Disc, ExternalLink } from "@backshelf/icons";

/** The controls on an entity page that register a key handler by name. */
export type EntityKeyName =
  "rename" | "comment" | "upload" | "delete" | "studio";

/** What a push of the entity scope attaches: where the running order goes
 *  from here, and the handlers the page's controls have registered. */
export type EntitySurface = {
  /** The previous track in the running order, or null at its start. */
  previousHref: string | null;
  /** The next track in the running order, or null at its end. */
  nextHref: string | null;
  /** The handler mounted under `name`, if the control is on the page. */
  handler: (name: EntityKeyName) => (() => void) | undefined;
  /** Track Studio drawer & DAW-open actions registered on the active track page. */
  trackStudio?: TrackStudioActions | null;
};

/** The keys that run what a control registered under `name`. */
const CONTROL_KEYS: {
  name: EntityKeyName;
  id: string;
  label: string;
  keys: string[];
}[] = [
  { name: "rename", id: "rename-track", label: "Rename track", keys: ["r"] },
  {
    name: "comment",
    id: "comment-on-audio",
    label: "Comment on the audio",
    keys: ["c"],
  },
  {
    name: "upload",
    id: "upload-audio",
    label: "Upload a new version",
    keys: ["a"],
  },
  {
    name: "delete",
    id: "delete-track",
    label: "Delete track",
    keys: ["mod+Backspace"],
  },
];

/** The keys that open the palette in a prefix command's mode, to change the
 *  track's status, priority or labels. */
const PALETTE_KEYS = [
  { id: "set-status", label: "Set status", keys: ["s"], seed: "status " },
  { id: "set-priority", label: "Set priority", keys: ["!"], seed: "priority " },
  { id: "set-labels", label: "Add label", keys: ["t"], seed: "label " },
];

/** Pushed while a track page is mounted. */
export const ENTITY_SCOPE = defineScope<EntitySurface>("entity");

/**
 * Pushed while the Track Studio drawer is open, above the sheet's modal push,
 * so its own toggle key (`w`) closes it from inside the drawer.
 */
export const TRACK_STUDIO_SCOPE = defineScope("track-studio");

/** The keys of a track page: its running order, and what its controls
 *  register. */
export const ENTITY_COMMANDS = [
  ...defineCommands(ENTITY_SCOPE, [
    {
      id: "previous-track",
      label: "Previous track",
      group: "Track",
      keys: ["{"],
      when: (ctx) => ctx.surface.previousHref !== null,
      run: (ctx) => {
        if (ctx.surface.previousHref !== null)
          ctx.router.push(ctx.surface.previousHref);
      },
    },
    {
      id: "next-track",
      label: "Next track",
      group: "Track",
      keys: ["}"],
      when: (ctx) => ctx.surface.nextHref !== null,
      run: (ctx) => {
        if (ctx.surface.nextHref !== null)
          ctx.router.push(ctx.surface.nextHref);
      },
    },
    ...PALETTE_KEYS.map(({ id, label, keys, seed }) => ({
      id,
      label,
      group: "Track" as const,
      keys,
      when: (ctx: CommandContext<EntitySurface>) =>
        ctx.canEdit && ctx.projectId !== null && ctx.route.kind === "track",
      run: (ctx: CommandContext<EntitySurface>) => ctx.palette.openWith(seed),
    })),
    ...CONTROL_KEYS.map(({ name, id, label, keys }) => ({
      id,
      label,
      group: "Track" as const,
      keys,
      when: (ctx: CommandContext<EntitySurface>) =>
        ctx.surface.handler(name) !== undefined,
      run: (ctx: CommandContext<EntitySurface>) =>
        ctx.surface.handler(name)?.(),
    })),
    {
      id: "inspect-daw-history",
      label: "Inspect DAW & history",
      group: "Track",
      keys: [],
      when: (ctx) =>
        ctx.surface.trackStudio != null && ctx.route?.kind === "track",
      run: (ctx) => ctx.surface.trackStudio?.openStudio(),
      palette: { icon: Disc },
    },
    {
      id: "open-in-daw",
      label: "Open in DAW",
      group: "Track",
      keys: [],
      when: (ctx) =>
        ctx.surface.trackStudio?.openInDaw != null &&
        ctx.route?.kind === "track",
      run: (ctx) => ctx.surface.trackStudio?.openInDaw?.(),
      palette: { icon: ExternalLink },
    },
  ]),
  ...defineCommands(
    ENTITY_SCOPE,
    [
      {
        id: "toggle-track-studio",
        label: "Toggle Track Studio",
        group: "Track",
        keys: ["w"],
        when: (ctx) => ctx.surface.handler("studio") !== undefined,
        run: (ctx) => ctx.surface.handler("studio")?.(),
      },
    ],
    { alsoIn: [TRACK_STUDIO_SCOPE] }
  ),
];
