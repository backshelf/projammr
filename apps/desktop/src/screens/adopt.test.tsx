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

  test("allows offline adoption with projectId null when no projects are listed", async () => {
    const calls = mockApp(base);
    const noProjects = { ...offer, projectId: null, projects: [] };
    const { rerender } = renderScreen(
      <Adopt offer={noProjects} connection="online" home="/Users/me" />
    );
    expect(screen.getByText("~/Music/new Project")).toBeTruthy();
    const loadingParagraph = screen.getByText("Loading projects…");
    expect(loadingParagraph).toBeTruthy();
    expect(screen.getByText("Project").getAttribute("for")).toBeNull();
    expect(loadingParagraph.getAttribute("id")).toBeNull();

    rerender(
      <Chrome nav="home">
        <Adopt offer={noProjects} connection="offline" home="/Users/me" />
      </Chrome>
    );
    expect(
      screen.getByText("Offline — projects load when dit reconnects.")
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Track it" }));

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
