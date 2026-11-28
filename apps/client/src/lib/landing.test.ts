import { describe, expect, it } from "bun:test";
import { landingHref } from "./landing";

const projects = [{ id: 1 }, { id: 2 }];

describe("landingHref", () => {
  it("honours explicit notebook and projects landings regardless of cookies", () => {
    expect(
      landingHref({
        landing: "notebook",
        defaultProject: 1,
        cookieProjectId: 1,
        projects,
      })
    ).toBe("/notes");
    expect(
      landingHref({
        landing: "projects",
        defaultProject: 1,
        cookieProjectId: 2,
        projects,
      })
    ).toBe("/projects");
  });

  it("opens the chosen project or falls back to /projects when missing or left", () => {
    expect(
      landingHref({
        landing: "project",
        defaultProject: 2,
        cookieProjectId: 1,
        projects,
      })
    ).toBe("/project/2");
    expect(
      landingHref({
        landing: "project",
        defaultProject: 5,
        cookieProjectId: 1,
        projects,
      })
    ).toBe("/projects");
    expect(
      landingHref({
        landing: "project",
        defaultProject: null,
        cookieProjectId: 1,
        projects,
      })
    ).toBe("/projects");
  });

  it("resolves last-project from a live cookie, falling back to single-project shortcut or /projects", () => {
    expect(
      landingHref({
        landing: "last-project",
        defaultProject: null,
        cookieProjectId: 2,
        projects,
      })
    ).toBe("/project/2");
    expect(
      landingHref({
        landing: "last-project",
        defaultProject: null,
        cookieProjectId: 404,
        projects: [{ id: 9 }],
      })
    ).toBe("/project/9");
    expect(
      landingHref({
        landing: "last-project",
        defaultProject: null,
        cookieProjectId: 404,
        projects,
      })
    ).toBe("/projects");
    expect(
      landingHref({
        landing: "last-project",
        defaultProject: null,
        cookieProjectId: null,
        projects: [],
      })
    ).toBe("/projects");
  });
});
