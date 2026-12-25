import { defineCommands, GLOBAL } from "@/components/commands/define";
import type { ActionContext } from "@/components/commands/types";
import type { ParsedRoute } from "@/lib/route-parser";
import { DIT_SETUP_HREF } from "@/lib/dit";
import { ACCOUNT_HREF, SETTINGS_HREF, settingsHref } from "@/lib/settings/href";
import {
  hrefFromParsedRoute,
  NEW_NOTE_HREF,
  NEW_PROJECT_HREF,
  NOTES_HREF,
  NOTES_TRASH_HREF,
  PROJECTS_HREF,
} from "@/lib/utils";
import {
  Archive,
  Disc,
  FileMusic,
  FileText,
  CircleDot,
  FolderPlus,
  GitBranch,
  Laptop,
  Message,
  LayoutGrid,
  Music,
  Notebook as NotebookIcon,
  Plug,
  Settings as SettingsIcon,
  Tag,
  Trash,
  UserCircle,
  Users,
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

/** Opens one of the project's settings pages, or its first when none is named. */
function goToProjectSettings(group?: string) {
  return (ctx: ActionContext) => {
    if (ctx.projectId === null) return;
    ctx.router.push(
      settingsHref({ section: "project", projectId: ctx.projectId, group })
    );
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
    palette: { icon: FileMusic },
  },
  {
    id: "go-to-tracks",
    label: "Tracks",
    group: "Go to",
    keys: ["g t"],
    when: inProject,
    run: goTo({ kind: "track-all" }),
    palette: { icon: Music },
  },
  {
    id: "go-to-sessions",
    label: "Sets",
    group: "Go to",
    keys: ["g s"],
    when: inProject,
    run: goTo({ kind: "session-all" }),
    palette: {
      icon: Disc,
      keywords: "sessions ableton live daw project files",
    },
  },
  {
    id: "go-to-feedback",
    label: "Feedback",
    group: "Go to",
    keys: ["g f"],
    when: inProject,
    run: goTo({ kind: "feedback" }),
    palette: { icon: Message, keywords: "open comments unread replies" },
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
    id: "go-to-trash",
    label: "Trash",
    group: "Go to",
    when: canEditInProject,
    run: goTo({ kind: "trash" }),
    palette: { icon: Trash },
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
    id: "go-to-deleted-notes",
    label: "Recently deleted notes",
    group: "Go to",
    run: (ctx) => ctx.router.push(NOTES_TRASH_HREF),
    palette: { icon: Trash },
  },
  {
    id: "go-to-projects",
    label: "All projects",
    group: "Go to",
    run: (ctx) => ctx.router.push(PROJECTS_HREF),
    palette: { icon: LayoutGrid, keywords: "switch project list" },
  },
  {
    id: "go-to-project-settings",
    label: "Project settings",
    group: "Go to",
    when: inProject,
    run: goToProjectSettings(),
    palette: { icon: SettingsIcon },
  },
  {
    id: "go-to-members",
    label: "Members",
    group: "Go to",
    when: inProject,
    run: goToProjectSettings("members"),
    palette: { icon: Users, keywords: "people team roles collaborators" },
  },
  {
    id: "invite-someone",
    label: "Invite someone",
    group: "New",
    when: canEditInProject,
    run: goToProjectSettings("members"),
    palette: { icon: Users, keywords: "add member collaborator" },
  },
  {
    id: "go-to-statuses",
    label: "Statuses",
    group: "Go to",
    when: inProject,
    run: goToProjectSettings("statuses"),
    palette: { icon: CircleDot, keywords: "edit status" },
  },
  {
    id: "go-to-labels",
    label: "Labels",
    group: "Go to",
    when: inProject,
    run: goToProjectSettings("labels"),
    palette: { icon: Tag, keywords: "edit label tags" },
  },
  {
    id: "go-to-machines",
    label: "Machines",
    group: "Go to",
    run: (ctx) => ctx.router.push(settingsHref({ section: "devices" })),
    palette: { icon: Laptop, keywords: "devices computers dit" },
  },
  {
    id: "go-to-connect-dit",
    label: "Connect dit",
    group: "Go to",
    run: (ctx) => ctx.router.push(DIT_SETUP_HREF),
    palette: {
      icon: Laptop,
      keywords: "download dit install desktop app another machine computer",
    },
  },
  {
    id: "go-to-account",
    label: "Account",
    group: "Go to",
    run: (ctx) => ctx.router.push(ACCOUNT_HREF),
    palette: { icon: UserCircle, keywords: "profile" },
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
    label: "Set",
    group: "New",
    keys: ["n s"],
    when: canEditInProject,
    run: goTo({ kind: "session-new" }),
    palette: {
      icon: Disc,
      keywords: "sessions ableton live daw project files",
    },
  },
  {
    id: "new-note",
    label: "Note",
    group: "New",
    keys: ["n n"],
    run: (ctx) => ctx.router.push(NEW_NOTE_HREF),
    palette: { icon: FileText },
  },
  {
    id: "new-project",
    label: "Project",
    group: "New",
    run: (ctx) => ctx.router.push(NEW_PROJECT_HREF),
    palette: { icon: FolderPlus, keywords: "create project" },
  },
]);
