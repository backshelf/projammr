import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

let status = 200;
const GET = mock(async () => ({ response: new Response("{}", { status }) }));
mock.module("@/lib/browser-api", () => ({ browserApi: { GET } }));
const navigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...navigation,
  useParams: () => ({ projectId: "3", route: ["track", "9"] }),
}));

const { ProjectProvider } = await import("@/hooks/use-project-role");
const { NotFoundBody, RouteNotFound } = await import("./RouteState");
const { ViewerCannotAdd } = await import("./ViewerCannotAdd");

afterEach(cleanup);

const mount = () =>
  render(
    <ProjectProvider project={{ id: 3, name: "People Band", role: "viewer" }}>
      <RouteNotFound />
    </ProjectProvider>
  );

describe("RouteNotFound", () => {
  it("tells someone who was removed that the project closed to them, not that the track is gone", async () => {
    status = 404;
    mount();
    expect(
      await screen.findByRole("heading", {
        name: "You no longer have access to People Band",
      })
    ).toBeTruthy();
    expect(screen.queryByText("Track not found")).toBeNull();
    expect(
      screen.getByRole("link", { name: "All projects" }).getAttribute("href")
    ).toBe("/projects");
  });

  it("keeps the page's own words while the project still opens", async () => {
    status = 200;
    mount();
    await GET.mock.results.at(-1)!.value;
    expect(
      await screen.findByRole("heading", { name: "Track not found" })
    ).toBeTruthy();
  });
});

describe("NotFoundBody", () => {
  it("speaks of the project when the address is one's", () => {
    render(<NotFoundBody />);
    expect(screen.getByText(/ask its owner to invite you again/)).toBeTruthy();
  });
});

describe("ViewerCannotAdd", () => {
  it("says why, and leads back to the list", () => {
    render(<ViewerCannotAdd kind="track" projectId={3} />);
    expect(
      screen.getByRole("heading", { name: "You can't add tracks here" })
    ).toBeTruthy();
    expect(
      screen.getByText(/You're a viewer in this project\. Ask its owner/)
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "All tracks" }).getAttribute("href")
    ).toBe("/project/3/track/all");
  });
});
