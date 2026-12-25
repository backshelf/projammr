import { describe, expect, it, mock } from "bun:test";
import { z } from "zod";

const registry = await import("@workspace/settings");
const trace = registry.defineSetting({
  key: "editor.trace",
  group: "editor",
  label: "Trace the editor",
  description: "Logs every editor transaction.",
  keywords: ["debug"],
  scopes: ["user"],
  schema: z.boolean(),
  default: false,
  control: { kind: "toggle" },
  audience: "admin",
});
const SETTINGS = { ...registry.SETTINGS, [trace.key]: trace };
mock.module("@workspace/settings", () => ({
  ...registry,
  SETTINGS,
  settingsReceivedBy: (isAdmin: boolean) =>
    Object.values(SETTINGS).filter(
      ({ audience }) => isAdmin || audience !== "admin"
    ),
}));

const { matchScoredSettingResults, settingResults } =
  await import("./settings-results");

/** The setting rows alone, without the hub's pages. */
const rowsFor = (...args: Parameters<typeof settingResults>) =>
  settingResults(...args).filter((result) => result.kind === "setting");

const keysFor = (isAdmin: boolean): string[] =>
  rowsFor({ isAdmin, project: null }).map(({ key }) => key);

describe("settingResults", () => {
  it("routes each personal setting to its group anchor and lists each setting once", () => {
    const results = rowsFor({ isAdmin: false, project: null });
    expect(results.length).toBeGreaterThan(0);
    for (const { key, href } of results) {
      const { group } = SETTINGS[key as keyof typeof SETTINGS];
      expect(href).toBe(`/settings/personal/${group}#${key}`);
    }

    const adminKeys = keysFor(true);
    expect(new Set(adminKeys).size).toBe(adminKeys.length);
  });

  it("restricts instance and admin-audience settings to instance admins", () => {
    expect(keysFor(false)).not.toContain("instance-access.registration");
    expect(keysFor(false)).not.toContain("editor.trace");

    const adminResults = rowsFor({ isAdmin: true, project: null });
    expect(
      adminResults.find(({ key }) => key === "instance-access.registration")
        ?.href
    ).toBe("/settings/instance/instance-access#instance-access.registration");
    expect(keysFor(true)).toContain("editor.trace");
  });

  it("adds project settings only when a project is active without altering personal hrefs", () => {
    expect(keysFor(false)).not.toContain("project-defaults.trackStatusId");

    const project = { id: 7, name: "Low Tide", role: "viewer" as const };
    const withProject = rowsFor({ isAdmin: false, project });
    expect(
      withProject.find(({ key }) => key === "project-defaults.trackStatusId")
        ?.href
    ).toBe(
      "/settings/project/7/project-defaults#project-defaults.trackStatusId"
    );

    const personalHrefs = (p: typeof project | null) =>
      rowsFor({ isAdmin: false, project: p })
        .map(({ href }) => href)
        .filter((href) => href.startsWith("/settings/personal/"));
    expect(personalHrefs(project)).toEqual(personalHrefs(null));
  });

  it("adds the hub's pages the caller can open, less those a command opens already", () => {
    const pagesFor = (role: "viewer" | "owner") =>
      settingResults({
        isAdmin: false,
        project: { id: 7, name: "Low Tide", role },
      })
        .filter(({ kind }) => kind === "page")
        .map(({ href }) => href);

    expect(pagesFor("owner")).toContain("/settings/project/7/danger");
    expect(pagesFor("viewer")).not.toContain("/settings/project/7/danger");
    expect(pagesFor("viewer")).toContain(
      "/settings/personal/account#account-password"
    );
    // "Members" is a Go to command.
    expect(pagesFor("owner")).not.toContain("/settings/project/7/members");
  });

  it("ranks a setting most people never touch below every other match", () => {
    const labels = matchScoredSettingResults(
      settingResults({ isAdmin: false, project: null }),
      "speed"
    ).map(({ entry }) => entry);
    const advanced = labels.map(
      (entry) => entry.kind === "setting" && entry.advanced
    );
    expect(advanced).toContain(true);
    expect(advanced).toEqual(
      advanced.toSorted((a, b) => Number(a) - Number(b))
    );
  });
});
