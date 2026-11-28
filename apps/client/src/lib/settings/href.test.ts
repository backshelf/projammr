import { describe, expect, it } from "bun:test";
import { isSettingsPath, settingsHref, settingsProjectId } from "./href";

describe("settings href helpers", () => {
  it("isSettingsPath matches only /settings and its descendants", () => {
    expect(isSettingsPath("/settings")).toBe(true);
    expect(isSettingsPath("/settings/project/7/labels")).toBe(true);
    expect(isSettingsPath("/settingsx")).toBe(false);
    expect(isSettingsPath("/project/7/settings")).toBe(false);
  });

  it("settingsProjectId parses numeric project ids from /settings/project/:id URLs only", () => {
    expect(settingsProjectId("/settings/project/7/assets")).toBe(7);
    expect(
      settingsProjectId(
        settingsHref({ section: "project", projectId: 12, group: "labels" })
      )
    ).toBe(12);
    expect(settingsProjectId("/settings/project/new")).toBeNull();
    expect(settingsProjectId("/project/7/settings")).toBeNull();
  });

  it("settingsHref builds section/project/group/anchor URLs and escapes unsafe group segments", () => {
    expect(
      settingsHref({ section: "project", projectId: 7, group: "labels" })
    ).toBe("/settings/project/7/labels");
    expect(settingsHref({ section: "project", group: "labels" })).toBe(
      "/settings/project"
    );
    expect(
      settingsHref({
        section: "personal",
        group: "editor",
        key: "editor.rhymePrefix",
      })
    ).toBe("/settings/personal/editor#editor.rhymePrefix");
    expect(settingsHref({ section: "personal", group: "a/b" })).toBe(
      "/settings/personal/a%2Fb"
    );
  });
});
