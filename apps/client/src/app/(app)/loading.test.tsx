import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import AdminLoading from "./admin/[[...tab]]/loading";
import NoteLoading from "./notes/[id]/loading";
import NotesLoading from "./notes/loading";
import ProjectRouteLoading from "./project/[projectId]/[...route]/loading";
import ProjectLoading from "./project/[projectId]/loading";
import ProjectsLoading from "./projects/loading";

describe("route loading skeletons", () => {
  const cases = [
    {
      name: "projects",
      Component: ProjectsLoading,
      label: "Loading projects",
    },
    {
      name: "project/[projectId]",
      Component: ProjectLoading,
      label: "Loading project",
    },
    {
      name: "project/[projectId]/[...route]",
      Component: ProjectRouteLoading,
      label: "Loading page",
    },
    {
      name: "notes",
      Component: NotesLoading,
      label: "Loading notebook",
    },
    {
      name: "notes/[id]",
      Component: NoteLoading,
      label: "Loading note",
    },
    {
      name: "admin/[[...tab]]",
      Component: AdminLoading,
      label: "Loading admin settings",
    },
  ];

  for (const { name, Component, label } of cases) {
    it(`${name} renders an accessible busy skeleton`, () => {
      const html = renderToStaticMarkup(<Component />);
      expect(html).toContain('aria-busy="true"');
      expect(html).toContain(`aria-label="${label}"`);
      expect(html).toContain('data-slot="skeleton"');
    });
  }
});
