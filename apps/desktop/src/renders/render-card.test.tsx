import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { fireEvent, screen } from "@testing-library/react";

import {
  argsOf,
  mockApp,
  renderScreen,
  signedIn,
  teardown,
} from "../test-support";
import { previewPlayer } from "./preview";
import { AUDITION_SEEK_SECONDS } from "./preview-player";
import { RenderBand } from "./render-list";
import { card } from "./test-cards";

beforeEach(() => {
  mockApp(signedIn());
});

afterEach(async () => {
  previewPlayer.release();
  await teardown();
});

describe("RenderCardView slider keyboard interaction", () => {
  test("ArrowLeft/ArrowRight/Home/End seek the preview slider and stopPropagation without moving RenderList focus", async () => {
    const path = "/Users/producer/Music/Exports/science123 v4.wav";
    const getSnap = spyOn(previewPlayer, "getSnapshot").mockReturnValue({
      filePath: path,
      playing: true,
      currentTime: 60,
      duration: 180,
      error: null,
      errorFilePath: null,
    });
    const seekBy = spyOn(previewPlayer, "seekBy").mockReturnValue();
    const seekFraction = spyOn(previewPlayer, "seekFraction").mockReturnValue();
    const parentKeys: string[] = [];

    renderScreen(
      <div onKeyDown={(event) => parentKeys.push(event.key)}>
        <RenderBand
          cards={[
            card({ id: 1 }),
            card({
              id: 2,
              files: [
                {
                  path: "/Users/producer/Music/Exports/other.wav",
                  size: 1024,
                },
              ],
              durationMs: 60_000,
            }),
          ]}
        />
      </div>
    );

    const slider = screen.getByRole("slider", { name: "Seek bounce preview" });
    expect(slider.className).toContain("min-h-6");
    slider.focus();
    expect(document.activeElement).toBe(slider);

    fireEvent.keyDown(slider, { key: "ArrowRight" });
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    fireEvent.keyDown(slider, { key: "Home" });
    fireEvent.keyDown(slider, { key: "End" });

    expect(seekBy.mock.calls).toEqual([
      [AUDITION_SEEK_SECONDS],
      [-AUDITION_SEEK_SECONDS],
    ]);
    expect(seekFraction.mock.calls).toEqual([[0], [1]]);
    // Stop propagation kept RenderList from moving focus/cursor to card 2 and kept keys from bubbling out.
    expect(parentKeys).toEqual([]);
    expect(document.activeElement).toBe(slider);
    const items = screen.getAllByRole("listitem");
    expect(items[0]?.getAttribute("data-cursor")).toBe("true");
    expect(items[1]?.getAttribute("data-cursor")).toBeNull();

    seekBy.mockRestore();
    seekFraction.mockRestore();
    getSnap.mockRestore();
  });

  test("surfaces preview load errors on the failing card instead of failing silently", async () => {
    mockApp(signedIn(), (command) => {
      if (command === "allow_media") {
        throw "D:/Bounces/science123 v4.wav is outside your projects and your home folder.";
      }
      return undefined;
    });

    renderScreen(<RenderBand cards={[card({ id: 1 })]} />);

    fireEvent.click(
      screen.getByRole("button", { name: "Play science123 v4.wav" })
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("outside your projects");
  });

  test("links added bounces to the web when webPath is present and omits the link when absent", async () => {
    const calls = mockApp(signedIn());
    renderScreen(
      <RenderBand
        cards={[
          card({
            id: 10,
            state: "added",
            webPath: "/project/4/session/812",
          }),
          card({
            id: 11,
            name: "other bounce",
            state: "added",
            webPath: null,
          }),
        ]}
      />
    );

    const openButtons = screen.getAllByRole("button", { name: "Open on web" });
    expect(openButtons).toHaveLength(1);
    fireEvent.click(openButtons[0]!);
    expect(argsOf(calls, "open_web")).toEqual([
      { path: "/project/4/session/812" },
    ]);
  });
});
