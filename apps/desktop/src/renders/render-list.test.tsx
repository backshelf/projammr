import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import {
  fireEvent,
  screen,
  waitFor,
  within,
  type RenderResult,
} from "@testing-library/react";

import type { RenderCard } from "../ipc";
import {
  argsOf,
  mockApp,
  base,
  renderScreen,
  signedIn,
  teardown,
  type Call,
} from "../test-support";
import { previewPlayer } from "./preview";
import { RenderBand } from "./render-list";
import { Chrome } from "../test-chrome";
import { card, MB, pair } from "./test-cards";
import { PanelActionsProvider, type PanelActions } from "../panel-actions";

let calls: Call[] = [];
beforeEach(() => {
  calls = mockApp(signedIn());
});
afterEach(async () => {
  previewPlayer.release();
  await teardown();
});

function show(cards: RenderCard[]): RenderResult {
  return renderScreen(<RenderBand cards={cards} />);
}

const focused = (): string | null =>
  document.activeElement?.getAttribute("data-render") ?? null;
const items = (): HTMLElement[] => screen.getAllByRole("listitem");
const selected = (): string | null =>
  items().find((item) => item.getAttribute("data-cursor") === "true")?.dataset
    .render ?? null;

describe("RenderBand", () => {
  test("hides empty or waiting-only cards and renders proposed, pair, uploading, queued, added, and fixture states", async () => {
    const empty = show([]);
    expect(empty.container.querySelector("[role=list]")).toBeNull();
    empty.rerender(<RenderBand cards={[card({ state: "waiting" })]} />);
    expect(empty.container.querySelector("[role=list]")).toBeNull();
    empty.unmount();

    show(base.renders);
    expect(items()).toHaveLength(3);
    expect(
      screen.getByRole("listitem", { name: "science123 v4.wav" })
    ).toBeTruthy();
    const pairCard = screen.getByRole("listitem", { name: "Mix.mp3 and .wav" });
    expect(
      within(pairCard).getByText(/^uploads the \.wav \([\d.]+ MB\)$/)
    ).toBeTruthy();
    expect(
      within(pairCard).getByText(/Uploading [\d.]+ MB of [\d.]+ MB/)
    ).toBeTruthy();
    expect(
      within(screen.getByRole("listitem", { name: "Demo.wav" })).getByRole(
        "button",
        { name: "Raise limit" }
      )
    ).toBeTruthy();

    await teardown();
    calls = mockApp(signedIn());
    show([
      card({
        id: 1,
        state: "uploading",
        progress: { sent: 12 * MB, total: 48 * MB },
      }),
      card({ id: 2, state: "queued-offline" }),
      card({ id: 3, state: "added" }),
    ]);
    expect(
      screen
        .getByRole("progressbar", { name: "Upload progress" })
        .getAttribute("aria-valuenow")
    ).toBe("25");
    expect(screen.getByText("Queued")).toBeTruthy();
    expect(screen.getByText(/Added as version/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add as version" })).toBeNull();
  });

  test("handles Add as version, Not a bounce, confirmed Never watch, over-limit actions, and refusal alerts", async () => {
    show([card({ id: 41 })]);
    fireEvent.click(screen.getByRole("button", { name: "Add as version" }));
    await waitFor(() =>
      expect(argsOf(calls, "accept_render")).toEqual([{ id: 41 }])
    );
    fireEvent.click(screen.getByRole("button", { name: "Not a bounce" }));
    await waitFor(() =>
      expect(argsOf(calls, "reject_render")).toEqual([
        { id: 41, mode: "not-a-bounce" },
      ])
    );

    const other = screen.getByRole("button", { name: "Other" });
    fireEvent.pointerDown(other);
    fireEvent.click(other);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Never watch Exports/" })
    );
    expect(argsOf(calls, "reject_render")).toHaveLength(1);
    fireEvent.click(await screen.findByRole("button", { name: "Never watch" }));
    await waitFor(() =>
      expect(argsOf(calls, "reject_render")[1]).toEqual({
        id: 41,
        mode: "never-here",
      })
    );

    await teardown();
    const went: unknown[] = [];
    const actions: PanelActions = {
      nav: "home",
      go: (to, tab) => went.push([to, tab]),
      back: () => undefined,
      report: () => undefined,
    };
    calls = mockApp(signedIn(), (command) => {
      if (command === "accept_render") throw "The hub refused the upload.";
    });
    renderScreen(
      <PanelActionsProvider value={actions}>
        <RenderBand
          cards={[
            card({
              id: 9,
              state: "over-limit",
              message: "No file of it fits 40 MB.",
            }),
          ]}
        />
      </PanelActionsProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "Raise limit" }));
    expect(went).toEqual([["settings", "bounces"]]);
    fireEvent.click(screen.getByRole("button", { name: "Add anyway" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The hub refused the upload."
    );
  });

  test("previews audio from 1/3 in, scrubs via slider, and releases player on unmount", async () => {
    const playFrom = spyOn(previewPlayer, "playFrom").mockResolvedValue();
    const release = spyOn(previewPlayer, "release");
    const { unmount } = show([pair()]);

    fireEvent.click(
      screen.getByRole("button", { name: "Play science123 v4.wav and .mp3" })
    );
    expect(playFrom.mock.calls[0]?.[0]).toBe(
      "/Users/producer/Music/Exports/science123 v4.wav"
    );
    expect(playFrom.mock.calls[0]?.[1]).toBeCloseTo(1 / 3, 10);
    unmount();
    expect(release).toHaveBeenCalled();
    playFrom.mockRestore();
    release.mockRestore();

    show([card()]);
    const path = "/Users/producer/Music/Exports/science123 v4.wav";
    const getSnap = spyOn(previewPlayer, "getSnapshot").mockReturnValue({
      filePath: path,
      playing: true,
      currentTime: 72,
      duration: 222,
      error: null,
      errorFilePath: null,
    });
    const seekFraction = spyOn(previewPlayer, "seekFraction").mockReturnValue();
    previewPlayer.pause();

    expect(
      await screen.findByRole("button", { name: "Pause science123 v4.wav" })
    ).toBeTruthy();
    const scrub = screen.getByRole("slider", { name: "Seek bounce preview" });
    spyOn(scrub, "getBoundingClientRect").mockReturnValue({
      left: 0,
      width: 200,
      top: 0,
      right: 200,
      bottom: 10,
      height: 10,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    fireEvent.click(scrub, { clientX: 50 });
    expect(seekFraction).toHaveBeenCalledWith(0.25);
    seekFraction.mockRestore();
    getSnap.mockRestore();
  });

  test("supports roving-tabindex arrow navigation, Y/N/Space/seek shortcuts, and ignores modified or button-Space keys", async () => {
    const playFrom = spyOn(previewPlayer, "playFrom").mockResolvedValue();
    const seekBy = spyOn(previewPlayer, "seekBy").mockReturnValue();
    const path = "/Users/producer/Music/Exports/science123 v4.wav";
    const getSnap = spyOn(previewPlayer, "getSnapshot").mockReturnValue({
      filePath: path,
      playing: true,
      currentTime: 30,
      duration: 222,
      error: null,
      errorFilePath: null,
    });

    show([
      card({ id: 1 }),
      card({ id: 2 }),
      card({ id: 3, state: "uploading" }),
    ]);
    const [first, second] = items();
    expect(first?.tabIndex).toBe(0);
    expect(second?.tabIndex).toBe(-1);

    first?.focus();
    fireEvent.keyDown(first!, { key: "ArrowRight" });
    fireEvent.keyDown(first!, { key: "ArrowLeft" });
    expect(seekBy.mock.calls.map((c) => c[0])).toEqual([10, -10]);

    const btn = within(first!).getByRole("button", { name: "Not a bounce" });
    btn.focus();
    fireEvent.keyDown(btn, { key: " " });
    expect(playFrom).not.toHaveBeenCalled();

    first?.focus();
    fireEvent.keyDown(first!, { key: "y", metaKey: true });
    expect(argsOf(calls, "accept_render")).toEqual([]);

    fireEvent.keyDown(first!, { key: "ArrowDown" });
    expect(selected()).toBe("2");
    expect(focused()).toBe("2");
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "y" });
    await waitFor(() =>
      expect(argsOf(calls, "accept_render")).toEqual([{ id: 2 }])
    );

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "End" });
    expect(selected()).toBe("3");
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "n" });
    expect(argsOf(calls, "reject_render")).toEqual([]);

    playFrom.mockRestore();
    seekBy.mockRestore();
    getSnap.mockRestore();
  });

  test("preserves focus on next card when active card is removed and syncs cursor on inner focus", async () => {
    const cards = [card({ id: 1 }), card({ id: 2 }), card({ id: 3 })];
    const { rerender } = show(cards);
    const [first] = items();
    first?.focus();
    fireEvent.keyDown(first!, { key: "ArrowDown" });
    expect(selected()).toBe("2");

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "n" });
    await waitFor(() => expect(argsOf(calls, "reject_render")).toHaveLength(1));
    rerender(
      <Chrome nav="home">
        <RenderBand cards={[cards[0]!, cards[2]!]} />
      </Chrome>
    );
    expect(selected()).toBe("3");
    await waitFor(() => expect(focused()).toBe("3"));

    const firstPlay = within(items()[0]!).getByRole("button", {
      name: /^Play/,
    });
    fireEvent.focus(firstPlay);
    expect(selected()).toBe("1");
  });

  test("Wrong set picker accepts chosen session, handles empty list, and blocks list shortcuts while open", async () => {
    show([
      card({
        id: 3,
        otherSets: [
          { sessionId: 55, name: "orchestral" },
          { sessionId: 56, name: "strings" },
        ],
      }),
    ]);

    const other = screen.getByRole("button", { name: "Other" });
    fireEvent.pointerDown(other);
    fireEvent.click(other);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Wrong set…" })
    );

    const pick = await screen.findByRole("button", { name: "strings" });
    fireEvent.keyDown(pick, { key: "y" });
    expect(argsOf(calls, "accept_render")).toEqual([]);

    fireEvent.click(pick);
    await waitFor(() =>
      expect(argsOf(calls, "accept_render")).toEqual([{ id: 3, session: 56 }])
    );

    await teardown();
    calls = mockApp(signedIn());
    show([card({ otherSets: [] })]);
    const other2 = screen.getByRole("button", { name: "Other" });
    fireEvent.pointerDown(other2);
    fireEvent.click(other2);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Wrong set…" })
    );
    expect(
      await screen.findByText("No other set in this folder is on the hub yet.")
    ).toBeTruthy();
  });
});
