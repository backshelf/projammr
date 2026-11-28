import { describe, expect, it } from "bun:test";
import { GROUPS, SETTINGS, type SettingScope } from "@workspace/settings";
import { hubLayout, type HubContext } from "./layout";

const EVERY_KEY = new Set(Object.keys(SETTINGS));
const PROJECT = { id: 7, name: "Night Bus", role: "viewer" } as const;

const PERSONAL_GROUP_IDS = new Set(
  GROUPS.filter((group) => group.section === "personal").map(({ id }) => id)
);

/** Every personal setting that takes a value at `scope`, as `hubLayout` rows them. */
const personalRowsAt = <S extends SettingScope>(scope: S) =>
  Object.values(SETTINGS)
    .filter(
      (setting) =>
        PERSONAL_GROUP_IDS.has(setting.group) && setting.scopes.includes(scope)
    )
    .map((setting) => ({ key: setting.key, scope }));

const layout = (context: Partial<HubContext> = {}) =>
  hubLayout({
    visible: EVERY_KEY,
    isAdmin: false,
    project: null,
    panes: [],
    ...context,
  });

const sectionIds = (context: Partial<HubContext>) =>
  layout(context).sections.map(({ id }) => id);

describe("hubLayout's sections", () => {
  it("shows Project when the page has a project, naming it", () => {
    const { sections } = layout({ project: PROJECT });
    const project = sections.find(({ id }) => id === "project");

    expect(sections.map(({ id }) => id)).toEqual([
      "personal",
      "project",
      "devices",
    ]);
    expect(project?.detail).toBe("Night Bus");
    expect(project?.href).toBe("/settings/project/7");
  });

  it("shows Instance to an instance admin only", () => {
    expect(sectionIds({ isAdmin: true })).toContain("instance");
    expect(sectionIds({ isAdmin: false })).not.toContain("instance");
  });

  it("keeps a section the caller cannot open out of the search", () => {
    const { index } = layout({ isAdmin: false });

    expect(index.every(({ section }) => section !== "Instance")).toBe(true);
    expect(new Set(index.map(({ key, scope }) => `${scope} ${key}`))).toEqual(
      new Set(personalRowsAt("user").map(({ key, scope }) => `${scope} ${key}`))
    );
  });
});

describe("hubLayout's groups", () => {
  it("generates the instance's member defaults from every personal setting", () => {
    const instance = layout({ isAdmin: true }).sections.find(
      ({ id }) => id === "instance"
    )!;
    const defaults = instance.entries.find(
      ({ id }) => id === "member-defaults"
    )!;

    expect(defaults.kind === "group" && defaults.rows).toEqual(
      personalRowsAt("instance")
    );
    expect(defaults.href).toBe("/settings/instance/member-defaults");
  });

  it("lists project groups in Instance at instance scope without per-project ids, keeping them in Project", () => {
    const instance = layout({ isAdmin: true }).sections.find(
      ({ id }) => id === "instance"
    )!;
    const rows = instance.entries.flatMap((entry) =>
      entry.kind === "group" && entry.id.startsWith("project-")
        ? entry.rows
        : []
    );
    const keys = rows.map(({ key }) => key);

    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every(({ scope }) => scope === "instance")).toBe(true);
    expect(keys).not.toContain("project-defaults.trackStatusId");
    expect(keys).not.toContain("project-defaults.collectionStatusId");
    expect(keys).not.toContain("project-defaults.labelIds");
    expect(keys.some((key) => key.startsWith("project-defaults."))).toBe(true);

    const project = layout({ project: PROJECT }).sections.find(
      ({ id }) => id === "project"
    )!;
    const projectDefaults = project.entries.find(
      ({ id }) => id === "project-defaults"
    );
    expect(
      projectDefaults?.kind === "group" && projectDefaults.rows
    ).toContainEqual({
      key: "project-defaults.trackStatusId",
      scope: "project",
    });
  });

  it("shows project member defaults for exactly the personal settings that take a value there", () => {
    const project = layout({ project: PROJECT }).sections.find(
      ({ id }) => id === "project"
    )!;
    const expectedRows = personalRowsAt("project");
    const defaults = project.entries.find(({ id }) => id === "member-defaults");

    if (expectedRows.length === 0) {
      expect(defaults).toBeUndefined();
    } else {
      expect(defaults?.kind === "group" && defaults.rows).toEqual(expectedRows);
    }
  });

  it("renders no group none of whose settings the caller receives", () => {
    const { sections, index } = layout({
      isAdmin: true,
      visible: new Set(["instance-access.registration"]),
    });

    expect(sections.find(({ id }) => id === "personal")!.entries).toEqual([]);
    expect(
      sections.find(({ id }) => id === "instance")!.entries.map(({ id }) => id)
    ).toEqual(["instance-access"]);
    expect(index.map(({ key }) => key)).toEqual([
      "instance-access.registration",
    ]);
  });
});

describe("hubLayout's panes", () => {
  const pane = (
    id: string,
    section: HubContext["panes"][number]["section"],
    order: number,
    minRole?: "viewer" | "editor" | "admin" | "owner"
  ) => ({ id, section, label: id, order, ...(minRole ? { minRole } : {}) });

  it("sorts a section's panes among its groups by order", () => {
    const personal = layout({
      panes: [
        pane("export", "personal", 10_000),
        pane("look", "personal", -10_000),
      ],
    }).sections[0]!;

    const ids = personal.entries.map(({ id, kind }) => `${kind} ${id}`);
    expect(ids[0]).toBe("pane look");
    expect(ids.at(-1)).toBe("pane export");
    expect(ids).toContain("group editor");
    expect(personal.entries[0]!.href).toBe("/settings/personal/look");
  });

  it("shows a project pane only to a role its minimum allows", () => {
    const panes = [
      pane("labels", "project", 10),
      pane("danger", "project", 90, "owner"),
    ];
    const entriesFor = (role: "viewer" | "owner") =>
      layout({ project: { ...PROJECT, role }, panes })
        .sections.find(({ id }) => id === "project")!
        .entries.filter((entry) => entry.kind === "pane")
        .map(({ id }) => id);

    expect(entriesFor("viewer")).toEqual(["labels"]);
    expect(entriesFor("owner")).toEqual(["labels", "danger"]);
  });
});
