import { defineCommands, GLOBAL } from "@/components/commands/define";
import type { ActionContext } from "@/components/commands/types";
import type { ParsedRoute } from "@/lib/route-parser";
import { SETTINGS_HREF } from "@/lib/settings/href";
import { hrefFromParsedRoute, NEW_NOTE_HREF, NOTES_HREF } from "@/lib/utils";
import {
  Archive,
  Disc,
  FileMusic,
  FileText,
  GitBranch,
  Music,
  Notebook as NotebookIcon,
  Plug,
  Settings as SettingsIcon,
  Waveform,
} from "@backshelf/icons";

/** `route` only makes sense with a project to scope it to — a no-op with no
 *  project keeps this safe even if `when` is ever wrong. */
function goTo(route: ParsedRoute) {
  return (ctx: ActionContext) => {
    if (ctx.projectId === null) return;
    ctx.router.push(hrefFromParsedRoute(route, ctx.projectId));
  };
}

const inProject = (ctx: ActionContext) => ctx.projectId !== null;
const canEditInProject = (ctx: ActionContext) =>
  ctx.projectId !== null && ctx.canEdit;

/** The `g` chords and the palette's destinations, and the `n` chords that
 *  open a new-record form. */
export const NAVIGATION_COMMANDS = defineCommands(GLOBAL, [
  {
    id: "go-to-project",
    label: "Project",
    group: "Go to",
    keys: ["g p"],
    when: inProject,
    run: goTo({ kind: "project" }),
    palette: { icon: FileMusic },
  },
  {
    id: "go-to-collections",
    label: "Collections",
    group: "Go to",
    keys: ["g c"],
    when: inProject,
    run: goTo({ kind: "collection-all" }),
  },
  {
    id: "go-to-tracks",
    label: "Tracks",
    group: "Go to",
    keys: ["g t"],
    when: inProject,
    run: goTo({ kind: "track-all" }),
  },
  {
    id: "go-to-sessions",
    label: "Sessions",
    group: "Go to",
    keys: ["g s"],
    when: inProject,
    run: goTo({ kind: "session-all" }),
  },
  {
    id: "go-to-archived-tracks",
    label: "Archived tracks",
    group: "Go to",
    keys: ["g a"],
    when: inProject,
    run: goTo({ kind: "track-archived" }),
    palette: { icon: Archive },
  },
  {
    id: "go-to-archived-collections",
    label: "Archived collections",
    group: "Go to",
    when: inProject,
    run: goTo({ kind: "collection-archived" }),
    palette: { icon: Archive },
  },
  {
    id: "go-to-samples",
    label: "Samples",
    group: "Go to",
    keys: ["g l"],
    when: inProject,
    run: goTo({ kind: "samples" }),
    palette: { icon: Waveform },
  },
  {
    id: "go-to-plugins",
    label: "Plugins",
    group: "Go to",
    keys: ["g u"],
    when: inProject,
    run: goTo({ kind: "plugins" }),
    palette: { icon: Plug },
  },
  {
    id: "go-to-repositories",
    label: "Repositories",
    group: "Go to",
    keys: ["g r"],
    when: inProject,
    run: goTo({ kind: "repos" }),
    palette: { icon: GitBranch },
  },
  {
    id: "go-to-settings",
    label: "Settings",
    group: "Go to",
    keys: ["g ,"],
    run: (ctx) => ctx.router.push(SETTINGS_HREF),
    palette: { icon: SettingsIcon },
  },
  {
    id: "go-to-notebook",
    label: "Notebook",
    group: "Go to",
    keys: ["g n"],
    run: (ctx) => ctx.router.push(NOTES_HREF),
    palette: { icon: NotebookIcon },
  },
  {
    id: "new-track",
    label: "Track",
    group: "New",
    keys: ["n t"],
    when: canEditInProject,
    run: goTo({ kind: "track-new" }),
    palette: { icon: Music },
  },
  {
    id: "new-collection",
    label: "Collection",
    group: "New",
    keys: ["n c"],
    when: canEditInProject,
    run: goTo({ kind: "collection-new" }),
    palette: { icon: FileMusic },
  },
  {
    id: "new-session",
    label: "Session",
    group: "New",
    keys: ["n s"],
    when: canEditInProject,
    run: goTo({ kind: "session-new" }),
    palette: { icon: Disc },
  },
  {
    id: "new-note",
    label: "Note",
    group: "New",
    keys: ["n n"],
    run: (ctx) => ctx.router.push(NEW_NOTE_HREF),
    palette: { icon: FileText },
  },
]);
