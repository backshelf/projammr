import { describe, expect, it, mock } from "bun:test";
import type { MemberRole } from "@workspace/api/api";

mock.module("server-only", () => ({}));

const { HUB_PANES } = await import("./index");
const { hubLayout } = await import("../layout");

const VISIBLE = new Set<string>([
  "editor.rhymePrefix",
  "editor.synonymPrefix",
  "instance-access.registration",
]);

const projectPaneIds = (role: MemberRole) =>
  hubLayout({
    visible: VISIBLE,
    isAdmin: false,
    project: { id: 7, name: "Low Tide", role },
    panes: HUB_PANES,
  })
    .sections.find(({ id }) => id === "project")
    ?.entries.map(({ id }) => id);

describe("the hub's panes", () => {
  it("offers the export to every member", () => {
    expect(projectPaneIds("viewer")).toContain("export");
  });

  it("shows the danger zone only to the project's owner", () => {
    expect(projectPaneIds("viewer")).not.toContain("danger");
    expect(projectPaneIds("editor")).not.toContain("danger");
    expect(projectPaneIds("admin")).not.toContain("danger");
    expect(projectPaneIds("owner")).toContain("danger");
  });
});
