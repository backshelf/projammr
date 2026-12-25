import type { HubPaneInfo } from "./types";

/**
 * Every pane as the nav, the hub's search and the command palette know it,
 * keyed `<section>/<id>`. It holds no component, so the browser can read it;
 * `index.ts` holds what each one shows.
 */
const PANE_CATALOGUE = {
  "personal/account": {
    label: "Account",
    command: "go-to-account",
    description:
      "Your name, photo, email and password, and where you are signed in.",
    order: 5,
    keywords: ["profile", "user", "me"],
    topics: [
      {
        label: "Name and photo",
        anchor: "account-profile",
        keywords: ["avatar", "picture", "image", "display name"],
      },
      {
        label: "Email address",
        anchor: "account-email",
        keywords: ["mail", "change email"],
      },
      {
        label: "Password",
        anchor: "account-password",
        keywords: ["change password", "sign in", "login"],
      },
      {
        label: "Signed-in devices",
        anchor: "account-devices",
        keywords: ["browsers", "sessions", "sign out", "log out"],
      },
      {
        label: "Connected apps",
        anchor: "account-apps",
        keywords: ["ai", "agent", "mcp", "claude", "disconnect", "assistant"],
      },
      {
        label: "Delete account",
        anchor: "account-delete",
        keywords: ["close account", "remove account"],
      },
    ],
  },
  "personal/export": {
    label: "Export and import",
    description:
      "Your own settings as a file: keep a copy, or take them to another instance. Importing one shows what would change before anything does.",
    order: 100,
    keywords: ["backup", "restore", "file", "download", "copy settings"],
  },
  "project/statuses": {
    label: "Statuses",
    command: "go-to-statuses",
    order: 10,
    minRole: "viewer",
    keywords: ["status", "stage", "progress", "workflow"],
  },
  "project/labels": {
    label: "Labels",
    command: "go-to-labels",
    order: 20,
    minRole: "viewer",
    keywords: ["label", "tag", "tags", "colour", "color"],
  },
  "project/relation-types": {
    label: "Relation types",
    order: 23,
    minRole: "viewer",
    keywords: ["relations", "links", "remix", "related tracks"],
  },
  "project/priorities": {
    label: "Priorities",
    order: 25,
    minRole: "viewer",
    keywords: ["priority", "urgent", "importance"],
  },
  "project/fields": {
    label: "Fields",
    order: 27,
    minRole: "viewer",
    keywords: ["custom fields", "columns", "metadata"],
  },
  "project/images": {
    label: "Images",
    order: 30,
    minRole: "viewer",
    keywords: ["artwork", "cover", "pictures", "photos"],
  },
  "project/assets": {
    label: "Assets",
    order: 40,
    minRole: "viewer",
    keywords: ["files", "uploads", "storage", "duplicates", "space"],
  },
  "project/members": {
    label: "Members",
    command: "go-to-members",
    order: 50,
    minRole: "viewer",
    keywords: [
      "invite",
      "people",
      "team",
      "collaborator",
      "roles",
      "permissions",
      "owner",
    ],
  },
  "project/export": {
    label: "Export",
    order: 55,
    minRole: "viewer",
    keywords: ["download", "backup", "zip", "csv"],
  },
  "project/changes": {
    label: "Recent changes",
    description: "Who changed which of these settings, and when.",
    order: 1100,
    minRole: "admin",
    keywords: ["history", "audit", "log"],
  },
  "project/share-links": {
    label: "Share links",
    order: 85,
    minRole: "editor",
    keywords: ["share", "link", "public", "guest", "password", "expiry"],
  },
  "project/danger": {
    label: "Danger zone",
    order: 2000,
    minRole: "owner",
    keywords: [
      "delete project",
      "archive project",
      "transfer ownership",
      "hand over",
    ],
  },
  "instance/users": {
    label: "Users",
    order: 20,
    keywords: ["people", "accounts", "admin", "reset link", "disable"],
  },
  "instance/machines": {
    label: "Everyone's machines",
    order: 25,
    keywords: ["dit", "computers", "devices"],
  },
  "instance/storage": {
    label: "Storage",
    order: 30,
    keywords: ["disk", "space", "usage", "quota"],
  },
  "instance/about": {
    label: "About",
    order: 40,
    keywords: ["version", "update", "release", "licence"],
  },
  "instance/changes": {
    label: "Recent changes",
    description: "Who changed which of these settings, and when.",
    order: 2100,
    keywords: ["history", "audit", "log"],
  },
  "devices/devices": {
    label: "Machines",
    command: "go-to-machines",
    description:
      "The computers you run dit on. The browsers you are signed in on are under Account.",
    order: 100,
    keywords: [
      "dit",
      "computer",
      "device",
      "laptop",
      "studio mac",
      "connect",
      "ableton",
      "desktop app",
    ],
  },
} as const satisfies Record<
  `${HubPaneInfo["section"]}/${string}`,
  Omit<HubPaneInfo, "id" | "section">
>;

export type HubPaneKey = keyof typeof PANE_CATALOGUE;

/** The catalogue as a list, each pane with the section and id its key names. */
export const HUB_PANES: readonly HubPaneInfo[] = Object.entries(
  PANE_CATALOGUE
).map(([key, pane]) => {
  const [section, id] = key.split("/") as [HubPaneInfo["section"], string];
  return { ...pane, section, id };
});
