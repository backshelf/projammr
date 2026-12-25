import { afterEach, describe, expect, test } from "bun:test";
import { fireEvent, screen, waitFor } from "@testing-library/react";

import type { AdoptOffer } from "../ipc";
import { argsOf, base, mockApp, renderScreen, teardown } from "../test-support";
import { Chrome } from "../test-chrome";
import { Adopt } from "./adopt";

afterEach(teardown);

const offer = base.adoptOffer as AdoptOffer;

describe("Adopt", () => {
  test("displays sync warning when synced and adopts into default or newly picked project", async () => {
    const calls = mockApp(base);
    renderScreen(<Adopt offer={offer} />);

    expect(
      screen.getByText(
        "This folder is synced by Dropbox. Two computers sharing one repo will corrupt it."
      )
    ).toBeTruthy();

    const projectLabel = screen.getByText("Project");
    const combobox = screen.getByRole("combobox");
    expect(projectLabel.getAttribute("for")).toBe(combobox.getAttribute("id"));

    fireEvent.click(screen.getByRole("button", { name: "Track it" }));
    await waitFor(() =>
      expect(argsOf(calls, "adopt")).toEqual([
        { folder: "/Users/me/Music/new Project", projectId: 4 },
      ])
    );

    fireEvent.click(screen.getByRole("combobox"));
    const choice = await screen.findByRole("option", { name: "EP" });
    fireEvent.pointerDown(choice);
    fireEvent.click(choice);
    fireEvent.click(screen.getByRole("button", { name: "Track it" }));
    await waitFor(() =>
      expect(argsOf(calls, "adopt")[1]).toEqual({
        folder: "/Users/me/Music/new Project",
        projectId: 7,
      })
    );
  });

  test("gates Track it until a project is picked when ambiguous, and auto-selects when one project arrives", async () => {
    const calls = mockApp(base);
    const { rerender } = renderScreen(
      <Adopt offer={{ ...offer, projectId: null }} />
    );
    const track = (): HTMLButtonElement =>
      screen.getByRole("button", { name: "Track it" });
    expect(track().disabled).toBe(true);

    rerender(
      <Chrome nav="home">
        <Adopt
          offer={{
            ...offer,
            projectId: null,
            projects: [{ id: 9, name: "Solo" }],
          }}
        />
      </Chrome>
    );
    expect(track().disabled).toBe(false);
    fireEvent.click(track());
    await waitFor(() =>
      expect(argsOf(calls, "adopt")).toEqual([
        { folder: "/Users/me/Music/new Project", projectId: 9 },
      ])
    );
  });

  test("disables Track it while loading and enables once ready with a project", async () => {
    const calls = mockApp(base);
    const loadingOffer: AdoptOffer = {
      ...offer,
      projects: [],
      projectId: null,
      projectsState: "loading",
      projectsError: null,
    };
    const { rerender } = renderScreen(
      <Adopt offer={loadingOffer} connection="online" home="/Users/me" />
    );
    const track = (): HTMLButtonElement =>
      screen.getByRole("button", { name: "Track it" });

    expect(screen.getByText("~/Music/new Project")).toBeTruthy();
    const loadingParagraph = screen.getByText("Loading projects…");
    expect(loadingParagraph).toBeTruthy();
    expect(loadingParagraph.getAttribute("role")).toBe("status");
    expect(loadingParagraph.getAttribute("aria-live")).toBe("polite");
    expect(loadingParagraph.getAttribute("aria-atomic")).toBe("true");
    expect(screen.getByText("Project").getAttribute("for")).toBeNull();
    expect(loadingParagraph.getAttribute("id")).toBeNull();
    expect(track().disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Track locally" })).toBeNull();

    rerender(
      <Chrome nav="home">
        <Adopt
          offer={{
            ...offer,
            projectId: null,
            projects: [{ id: 9, name: "Solo" }],
            projectsState: "ready",
            projectsError: null,
          }}
          connection="online"
          home="/Users/me"
        />
      </Chrome>
    );
    expect(track().disabled).toBe(false);
    fireEvent.click(track());
    await waitFor(() =>
      expect(argsOf(calls, "adopt")).toEqual([
        { folder: "/Users/me/Music/new Project", projectId: 9 },
      ])
    );
  });

  test("guides zero-project producers to create a project on web and refresh without exposing Track locally", async () => {
    const calls = mockApp(base);
    const emptyOffer: AdoptOffer = {
      ...offer,
      projects: [],
      projectId: null,
      projectsState: "ready",
      projectsError: null,
    };
    renderScreen(<Adopt offer={emptyOffer} connection="online" />);

    const track = screen.getByRole("button", {
      name: "Track it",
    }) as HTMLButtonElement;
    expect(track.disabled).toBe(true);
    expect(
      screen.getByText(
        "No projects on your hub yet. Create one on the web, then refresh."
      )
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Track locally" })).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Create project on web" })
    );
    await waitFor(() =>
      expect(argsOf(calls, "open_web")).toEqual([{ path: null }])
    );

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() =>
      expect(argsOf(calls, "refresh_offer_projects")).toHaveLength(1)
    );
  });

  test("shows error, Retry, and explicit local-only Track locally when project loading fails", async () => {
    const calls = mockApp(base);
    const failedOffer: AdoptOffer = {
      ...offer,
      projects: [],
      projectId: null,
      projectsState: "failed",
      projectsError: "The hub returned 503 Service Unavailable.",
    };
    renderScreen(<Adopt offer={failedOffer} connection="online" />);

    const track = screen.getByRole("button", {
      name: "Track it",
    }) as HTMLButtonElement;
    expect(track.disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toBe(
      "The hub returned 503 Service Unavailable."
    );
    expect(
      screen.getByText(
        "Tracking locally keeps saves on this computer only and will not sync to a hub project."
      )
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(argsOf(calls, "refresh_offer_projects")).toHaveLength(1)
    );

    fireEvent.click(screen.getByRole("button", { name: "Track locally" }));
    await waitFor(() =>
      expect(argsOf(calls, "adopt")).toEqual([
        { folder: "/Users/me/Music/new Project", projectId: null },
      ])
    );
  });

  test("requires explicit Track locally action when offline instead of Track it", async () => {
    const calls = mockApp(base);
    const offlineOffer: AdoptOffer = {
      ...offer,
      projectId: null,
      projects: [],
      projectsState: "loading",
      projectsError: null,
    };
    renderScreen(
      <Adopt offer={offlineOffer} connection="offline" home="/Users/me" />
    );

    const track = screen.getByRole("button", {
      name: "Track it",
    }) as HTMLButtonElement;
    expect(track.disabled).toBe(true);
    expect(
      screen.getByText("Offline — projects load when dit reconnects.")
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Tracking locally keeps saves on this computer only and will not sync to a hub project."
      )
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Track locally" }));
    await waitFor(() =>
      expect(argsOf(calls, "adopt")).toEqual([
        { folder: "/Users/me/Music/new Project", projectId: null },
      ])
    );
  });

  test("declines folder on Not now and surfaces adopt refusal errors", async () => {
    const calls = mockApp(base, (command) => {
      if (command === "adopt") throw "That folder is already tracked.";
    });
    renderScreen(<Adopt offer={offer} />);

    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() =>
      expect(argsOf(calls, "decline_folder")).toEqual([
        { folder: "/Users/me/Music/new Project" },
      ])
    );

    fireEvent.click(screen.getByRole("button", { name: "Track it" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "That folder is already tracked."
    );
  });
});
