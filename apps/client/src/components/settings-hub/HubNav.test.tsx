import { afterEach, describe, expect, it, mock } from "bun:test";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { expectLabelInName } from "@workspace/test/label-in-name";
import type { ComponentProps } from "react";
import type { HubNavSection } from "@/components/settings-hub/HubNav";

const push = mock();
const prefetch = mock();

// `mock.module` is not hoisted: it must run before `HubNav` is imported, since
// that import is what evaluates `next/link` and `next/navigation`.
mock.module("next/link", () => ({
  __esModule: true,
  default: function StubLink({
    href,
    children,
    ...rest
  }: ComponentProps<"a"> & { href: unknown }) {
    return (
      <a href={String(href)} {...rest}>
        {children}
      </a>
    );
  },
  useLinkStatus: () => ({ pending: false }),
}));

mock.module("next/navigation", () => ({
  useRouter: () => ({ push, prefetch }),
}));

const { HubNav } = await import("@/components/settings-hub/HubNav");

const sections: HubNavSection[] = [
  {
    id: "personal",
    label: "Personal",
    href: "/settings/personal",
    entries: [
      {
        id: "appearance",
        label: "Appearance",
        href: "/settings/personal/appearance",
        advanced: false,
      },
      {
        id: "playback",
        label: "Playback",
        href: "/settings/personal/playback",
        advanced: false,
      },
    ],
  },
  {
    id: "project",
    label: "Project",
    detail: "Night Drive",
    href: "/settings/project/1",
    entries: [
      {
        id: "members",
        label: "Members",
        href: "/settings/project/1/members",
        advanced: false,
      },
      {
        id: "statuses",
        label: "Statuses",
        href: "/settings/project/1/statuses",
        advanced: false,
      },
    ],
  },
];

describe("HubNav", () => {
  afterEach(() => {
    cleanup();
    push.mockClear();
    prefetch.mockClear();
  });

  it("expands only the active desktop section by default and toggles others on demand", () => {
    render(
      <HubNav
        sections={sections}
        place={{ section: "personal", entry: "appearance" }}
      />
    );

    expect(screen.getByRole("link", { name: "Appearance" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Members" })).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Expand Project pages" })
    );
    expect(screen.getByRole("link", { name: "Members" })).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Collapse Project pages" })
    );
    expect(screen.queryByRole("link", { name: "Members" })).toBeNull();
  });

  it("names the page it is on in the phone's picker, which opens the section's other pages", () => {
    const { rerender } = render(
      <HubNav
        sections={sections}
        place={{ section: "personal", entry: "appearance" }}
      />
    );

    const trigger = screen.getByRole("button", {
      name: "Personal · Appearance",
    });
    expectLabelInName(trigger);
    expect(trigger.textContent).toContain("Appearance");

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("option", { name: "Playback" }));
    expect(push).toHaveBeenCalledWith("/settings/personal/playback");

    rerender(
      <HubNav
        sections={sections}
        place={{ section: "project", entry: "members" }}
      />
    );
    const projectTrigger = screen.getByRole("button", {
      name: "Project · Members",
    });
    expectLabelInName(projectTrigger);
    expect(projectTrigger.textContent).toContain("Members");
  });

  it("folds the advanced pages, except while one of them is the page", () => {
    const withLab: HubNavSection[] = [
      {
        ...sections[0]!,
        entries: [
          ...sections[0]!.entries,
          {
            id: "lab",
            label: "Lab",
            href: "/settings/personal/lab",
            advanced: true,
          },
        ],
      },
    ];
    const { rerender } = render(
      <HubNav
        sections={withLab}
        place={{ section: "personal", entry: "appearance" }}
      />
    );
    expect(screen.queryByRole("link", { name: "Lab" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
    expect(screen.getByRole("link", { name: "Lab" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
    expect(screen.queryByRole("link", { name: "Lab" })).toBeNull();

    rerender(
      <HubNav
        sections={withLab}
        place={{ section: "personal", entry: "lab" }}
      />
    );
    expect(
      screen.getByRole("link", { name: "Lab" }).getAttribute("aria-current")
    ).toBe("page");
  });

  it("lists no pages under a section with only one", () => {
    render(
      <HubNav
        sections={[
          sections[0]!,
          {
            id: "devices",
            label: "Machines",
            href: "/settings/devices",
            entries: [
              {
                id: "devices",
                label: "Machines",
                href: "/settings/devices/devices",
                advanced: false,
              },
            ],
          },
        ]}
        place={{ section: "devices", entry: "devices" }}
      />
    );
    const nav = screen.getByRole("navigation", { name: "Settings" });
    const machines = within(nav).getAllByRole("link", { name: "Machines" });
    expect(machines).toHaveLength(1);
    expect(machines[0]!.getAttribute("aria-current")).toBe("page");
  });

  it("prefetches desktop settings links on hover intent", () => {
    render(
      <HubNav
        sections={sections}
        place={{ section: "personal", entry: "appearance" }}
      />
    );

    const desktopNav = screen.getByRole("navigation", { name: "Settings" });
    const projectLink = within(desktopNav).getByRole("link", {
      name: "Project",
    });
    fireEvent.mouseEnter(projectLink);
    fireEvent.mouseEnter(projectLink);

    expect(prefetch).toHaveBeenCalledTimes(1);
    expect(prefetch).toHaveBeenCalledWith("/settings/project/1");
  });
});
