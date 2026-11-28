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

const { matchSettingResults, settingResults } =
  await import("./settings-results");

const keysFor = (isAdmin: boolean): string[] =>
  settingResults({ isAdmin, project: null }).map(({ key }) => key);

describe("settingResults", () => {
  it("routes each personal setting to its group anchor and lists each setting once", () => {
    const results = settingResults({ isAdmin: false, project: null });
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

    const adminResults = settingResults({ isAdmin: true, project: null });
    expect(
      adminResults.find(({ key }) => key === "instance-access.registration")
        ?.href
    ).toBe("/settings/instance/instance-access#instance-access.registration");
    expect(keysFor(true)).toContain("editor.trace");
  });

  it("adds project settings only when a project is active without altering personal hrefs", () => {
    expect(keysFor(false)).not.toContain("project-defaults.trackStatusId");

    const project = { id: 7, name: "Low Tide", role: "viewer" as const };
    const withProject = settingResults({ isAdmin: false, project });
    expect(
      withProject.find(({ key }) => key === "project-defaults.trackStatusId")
        ?.href
    ).toBe(
      "/settings/project/7/project-defaults#project-defaults.trackStatusId"
    );

    const personalHrefs = (p: typeof project | null) =>
      settingResults({ isAdmin: false, project: p })
        .map(({ href }) => href)
        .filter((href) => href.startsWith("/settings/personal/"));
    expect(personalHrefs(project)).toEqual(personalHrefs(null));
  });
});

describe("matchSettingResults", () => {
  const results = settingResults({ isAdmin: true, project: null });

  it("matches all query words across label, description, and keywords, and returns nothing for blank queries", () => {
    const rhymes = matchSettingResults(results, "rhyme").map(({ key }) => key);
    expect(rhymes).toContain("editor.rhymePrefix");
    expect(rhymes).not.toContain("editor.synonymPrefix");

    expect(
      matchSettingResults(results, "Lyrics TRIGGER").map(({ key }) => key)
    ).toEqual(["editor.rhymePrefix", "editor.synonymPrefix"]);
    expect(
      matchSettingResults(results, "sign up register").map(({ key }) => key)
    ).toEqual(["instance-access.registration"]);
    expect(matchSettingResults(results, "  ")).toEqual([]);
  });
});
