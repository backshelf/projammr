import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import AdminLoading from "./admin/[[...tab]]/loading";
import InviteLoading from "./invite/[token]/loading";
import AppRootLoading from "./loading";
import NoteLoading from "./notes/[id]/loading";
import NotesLoading from "./notes/loading";
import ProfileLoading from "./profile/loading";
import ProjectRouteLoading from "./project/[projectId]/[...route]/loading";
import ProjectLoading from "./project/[projectId]/loading";
import ProjectsLoading from "./projects/loading";
import SettingsDevicesLoading from "./settings/devices/loading";
import SettingsInstanceLoading from "./settings/instance/[[...group]]/loading";
import SettingsLoading from "./settings/loading";
import SettingsPersonalLoading from "./settings/personal/[[...group]]/loading";
import SettingsProjectLoading from "./settings/project/[[...rest]]/loading";

describe("route loading skeletons", () => {
  const cases = [
    {
      name: "(app) root",
      Component: AppRootLoading,
      label: "Loading",
    },
    {
      name: "profile",
      Component: ProfileLoading,
      label: "Loading profile",
    },
    {
      name: "invite/[token]",
      Component: InviteLoading,
      label: "Loading invite",
    },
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
    {
      name: "settings",
      Component: SettingsLoading,
      label: "Loading settings",
    },
    {
      name: "settings/personal/[[...group]]",
      Component: SettingsPersonalLoading,
      label: "Loading settings",
    },
    {
      name: "settings/project/[[...rest]]",
      Component: SettingsProjectLoading,
      label: "Loading settings",
    },
    {
      name: "settings/instance/[[...group]]",
      Component: SettingsInstanceLoading,
      label: "Loading settings",
    },
    {
      name: "settings/devices",
      Component: SettingsDevicesLoading,
      label: "Loading settings",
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
