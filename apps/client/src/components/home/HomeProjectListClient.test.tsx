import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ComponentProps } from "react";

mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));

const { HomeProjectListClient } = await import("./HomeProjectListClient");

afterEach(cleanup);

const PROJECTS = [
  {
    id: 1,
    name: "Zeta Album",
    image: null,
    trackCount: 3,
    archivedTrackCount: 0,
    archived: false,
    unreadComments: 0,
    activityAt: "2026-06-05T00:00:00.000Z",
    relativeActivity: "1 day ago",
  },
  {
    id: 2,
    name: "Alpha EP",
    image: null,
    trackCount: 12,
    archivedTrackCount: 0,
    archived: false,
    unreadComments: 0,
    activityAt: "2026-06-01T00:00:00.000Z",
    relativeActivity: "5 days ago",
  },
];

describe("HomeProjectListClient", () => {
  it("filters projects by name and sorts by name or track count", () => {
    render(<HomeProjectListClient projects={PROJECTS} />);

    const linkNames = () =>
      screen.getAllByRole("link").map((el) => el.textContent ?? "");
    expect(linkNames()[0]).toContain("Zeta Album");

    fireEvent.change(screen.getByLabelText("Sort projects"), {
      target: { value: "tracks" },
    });
    expect(linkNames()[0]).toContain("Alpha EP");

    fireEvent.change(screen.getByLabelText("Search projects"), {
      target: { value: "zeta" },
    });
    expect(linkNames()).toHaveLength(1);
    expect(linkNames()[0]).toContain("Zeta Album");
  });

  it("folds archived projects away, and opens them on a search that finds one", () => {
    render(
      <HomeProjectListClient
        projects={[PROJECTS[0]!, { ...PROJECTS[1]!, archived: true }]}
      />
    );
    const fold = () =>
      screen.getByRole("button", { name: /1 archived project/ });

    expect(screen.queryByRole("link", { name: /Alpha EP/ })).toBeNull();
    fireEvent.click(fold());
    expect(screen.getByRole("link", { name: /Alpha EP/ })).toBeTruthy();
    fireEvent.click(fold());

    fireEvent.change(screen.getByLabelText("Search projects"), {
      target: { value: "alpha" },
    });
    expect(fold().getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("link", { name: /Alpha EP/ })).toBeTruthy();
    expect(screen.queryByText("No projects match.")).toBeNull();
  });
});
