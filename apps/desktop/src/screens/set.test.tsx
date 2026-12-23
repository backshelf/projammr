import { afterEach, describe, expect, test } from "bun:test";
import {
  act,
  cleanup,
  type RenderResult,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { emit, TauriEvent } from "@tauri-apps/api/event";

import type { OpenSet, Snapshot } from "../ipc";
import {
  argsOf,
  base,
  mockApp,
  renderScreen,
  signedIn,
  teardown,
} from "../test-support";
import { Chrome } from "../test-chrome";
import { SetScreen } from "./set";

afterEach(teardown);

/** The fixture's set with its quiet defaults: no draft kept in the app, no live tracks, no proposal. */
function quiet(changes: Partial<Snapshot> = {}): Snapshot {
  return signedIn({
    draft: "",
    liveTracks: null,
    trackProposal: null,
    ...changes,
  });
}

function showSet(snapshot: Snapshot): RenderResult {
  return renderScreen(
    <SetScreen snapshot={snapshot} open={snapshot.open as OpenSet} />
  );
}

const message = (): HTMLTextAreaElement =>
  screen.getByRole("textbox", { name: "Commit message" });
const chip = (name: string): HTMLElement =>
  screen.getByRole("button", { name });

describe("SetScreen", () => {
  test("masthead opens the assigned track or session on the web and omits the link before first push", async () => {
    const snapshot = quiet();
    const calls = mockApp(snapshot);
    const { unmount } = showSet(snapshot);

    expect(screen.getByRole("heading", { name: "science123" })).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: /Open song on the web/ })
    );
    await waitFor(() =>
      expect(argsOf(calls, "open_web")).toEqual([
        { path: "/project/4/track/12" },
      ])
    );
    unmount();

    const unassigned = quiet({
      open: {
        ...(snapshot.open as OpenSet),
        track: null,
        webPath: "/project/4/session/812",
      },
    });
    const unassignedCalls = mockApp(unassigned);
    const second = showSet(unassigned);
    fireEvent.click(screen.getByRole("button", { name: /Open on the web/ }));
    await waitFor(() =>
      expect(argsOf(unassignedCalls, "open_web")).toEqual([
        { path: "/project/4/session/812" },
      ])
    );
    second.unmount();

    const unpushed = quiet({
      open: { ...(snapshot.open as OpenSet), webPath: null },
    });
    mockApp(unpushed);
    showSet(unpushed);
    expect(screen.queryByText(/Open (song )?on the web/)).toBeNull();
  });

  test("commit suggestions toggle cleanly and typed edits take precedence over new saves", () => {
    const first = quiet();
    mockApp(first);
    const { rerender } = showSet(first);
    const showNext = (snapshot: Snapshot): void =>
      rerender(
        <Chrome nav="home">
          <SetScreen snapshot={snapshot} open={snapshot.open as OpenSet} />
        </Chrome>
      );

    expect(message().value).toBe(
      "+1 track, +EQ Eight on Bass, tempo 120 \u2192 124"
    );

    // Toggling off drops the clause; toggling back on restores it.
    fireEvent.click(chip("+EQ Eight on Bass"));
    expect(message().value).toBe("+1 track, tempo 120 \u2192 124");
    expect(chip("+EQ Eight on Bass").getAttribute("aria-pressed")).toBe(
      "false"
    );
    fireEvent.click(chip("+EQ Eight on Bass"));
    expect(message().value).toBe(
      "+1 track, +EQ Eight on Bass, tempo 120 \u2192 124"
    );

    // Untouched suggestion follows new saves.
    showNext(quiet({ clauses: [{ kind: "scenes", text: "+2 scenes" }] }));
    expect(message().value).toBe("+2 scenes");

    // Once edited, typed text wins over new saves and re-added chips append to it.
    showNext(first);
    fireEvent.click(chip("+EQ Eight on Bass"));
    fireEvent.change(message(), { target: { value: "kick tightened" } });
    fireEvent.click(chip("+EQ Eight on Bass"));
    expect(message().value).toBe("kick tightened, +EQ Eight on Bass");
    showNext(quiet({ clauses: [{ kind: "scenes", text: "+2 scenes" }] }));
    expect(message().value).toBe("kick tightened, +EQ Eight on Bass");
  });

  test("draft persists per set, survives remount via snapshot, and resets after an external commit", async () => {
    const snapshot = quiet();
    const calls = mockApp(snapshot);
    const { unmount } = showSet(snapshot);

    fireEvent.click(chip("tempo 120 \u2192 124"));
    await waitFor(() =>
      expect(argsOf(calls, "set_draft")).toEqual([
        { set: snapshot.open?.path, message: "+1 track, +EQ Eight on Bass" },
      ])
    );
    unmount();

    // Remounting with app snapshot restores draft and chip pressed states.
    const second = showSet(quiet({ draft: "+1 track, +EQ Eight on Bass" }));
    expect(message().value).toBe("+1 track, +EQ Eight on Bass");
    expect(chip("tempo 120 \u2192 124").getAttribute("aria-pressed")).toBe(
      "false"
    );

    // Switching to another set does not leak the previous set's draft.
    fireEvent.change(message(), { target: { value: "for science123" } });
    second.unmount();
    const other = {
      ...snapshot,
      open: {
        ...(snapshot.open as OpenSet),
        path: "/Users/me/Music/science Project/other.als",
        name: "other",
      },
    };
    const third = showSet(other);
    expect(message().value).toBe(
      "+1 track, +EQ Eight on Bass, tempo 120 \u2192 124"
    );
    third.unmount();

    // External commit clears the draft so later saves start fresh.
    const { rerender } = showSet(snapshot);
    fireEvent.change(message(), { target: { value: "stale draft" } });
    const committed = quiet({
      saves: [],
      draft: "",
      lastCommit: { message: "cli commit", at: 1760000000000, push: "pending" },
    });
    rerender(
      <Chrome nav="home">
        <SetScreen snapshot={committed} open={committed.open as OpenSet} />
      </Chrome>
    );
    expect(screen.getByText("Nothing to commit")).toBeTruthy();

    const afterSave = quiet({
      draft: "",
      lastCommit: { message: "cli commit", at: 1760000000000, push: "pushed" },
    });
    rerender(
      <Chrome nav="home">
        <SetScreen snapshot={afterSave} open={afterSave.open as OpenSet} />
      </Chrome>
    );
    expect(message().value).toBe(
      "+1 track, +EQ Eight on Bass, tempo 120 \u2192 124"
    );
  });

  test("commits via button or Cmd+Enter (not bare Enter), shows in-flight state, and focuses on window focus", async () => {
    let finish: () => void = () => undefined;
    const snapshot = quiet();
    const calls = mockApp(snapshot, (command) => {
      if (command === "commit") {
        return new Promise<void>((resolve) => {
          finish = resolve;
        });
      }
      return undefined;
    });
    showSet(snapshot);

    await act(() => emit(TauriEvent.WINDOW_FOCUS));
    await waitFor(() => expect(document.activeElement).toBe(message()));

    fireEvent.keyDown(message(), { key: "Enter" });
    expect(argsOf(calls, "commit")).toEqual([]);

    fireEvent.change(message(), { target: { value: "added strings" } });
    fireEvent.click(screen.getByRole("button", { name: /^Commit/ }));
    expect(
      await screen.findByRole("button", { name: /^Committing…/ })
    ).toBeTruthy();
    await act(async () => {
      finish();
    });
    expect(argsOf(calls, "commit")).toEqual([
      { set: snapshot.open?.path, message: "added strings" },
    ]);

    cleanup();
    const shortcutCalls = mockApp(snapshot);
    showSet(snapshot);
    fireEvent.keyDown(message(), { key: "Enter", metaKey: true });
    await waitFor(() =>
      expect(argsOf(shortcutCalls, "commit")).toEqual([
        {
          set: snapshot.open?.path,
          message: "+1 track, +EQ Eight on Bass, tempo 120 \u2192 124",
        },
      ])
    );
  });

  test("surfaces commit refusal as an alert without discarding the draft", async () => {
    const snapshot = quiet();
    mockApp(snapshot, (command) => {
      if (command === "commit") throw "Nothing to commit since added strings.";
    });
    showSet(snapshot);
    fireEvent.change(message(), { target: { value: "again" } });

    fireEvent.click(screen.getByRole("button", { name: /^Commit/ }));

    const refusal = await screen.findByRole("alert");
    expect(refusal.textContent).toBe("Nothing to commit since added strings.");
    expect(message().getAttribute("aria-invalid")).toBe("true");
    expect(message().value).toBe("again");
  });

  test("lists saves with unreadable fallback, push statuses, and 5-save Show all disclosure", () => {
    const snapshot = quiet();
    mockApp(snapshot);
    const { unmount } = showSet(snapshot);

    const region = screen.getByRole("region", { name: /saves since/ });
    expect(region.textContent).toContain("tempo 120 \u2192 124");
    expect(within(region).getByText("+EQ Eight on Bass")).toBeTruthy();
    expect(
      within(region).getByText("Couldn\u2019t read this save")
    ).toBeTruthy();
    expect(screen.getByRole("img", { name: "Pushing" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Waiting to push" })).toBeTruthy();
    unmount();

    const sample = quiet().saves[0]!;
    const many = Array.from({ length: 7 }, (_, index) => ({
      ...sample,
      id: `save-${index}`,
      at: sample.at - index * 60_000,
    }));
    mockApp(quiet({ saves: many }));
    showSet(quiet({ saves: many }));

    const capped = screen.getByRole("region", { name: /7 saves since/ });
    expect(within(capped).getAllByRole("listitem")).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", { name: "Show all 7 saves" }));
    expect(within(capped).getAllByRole("listitem")).toHaveLength(7);
    fireEvent.click(screen.getByRole("button", { name: "Show fewer saves" }));
    expect(within(capped).getAllByRole("listitem")).toHaveLength(5);
  });

  test("shows nothing-to-commit state with last commit and unlit skyline when saves are empty", () => {
    const snapshot = quiet({
      saves: [],
      tracksChanged: [],
      latestMeta: quiet().headMeta,
      renders: base.renders,
    });
    mockApp(snapshot);
    const { container } = showSet(snapshot);

    expect(screen.getByText("Nothing to commit")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("heading", { name: "Last commit" })).toBeTruthy();
    expect(screen.getByText("added strings")).toBeTruthy();
    expect(screen.getByRole("heading", { name: /New bounce/ })).toBeTruthy();
    expect(container.querySelectorAll("[data-diff-bar]").length).toBe(3);
    expect(container.querySelectorAll("[data-mark]").length).toBe(0);
  });

  test("handles track proposal selection and surfaces refusal alerts", async () => {
    const snapshot = quiet({
      trackProposal: {
        choices: [
          { label: "Canopy", track: "12" },
          { label: "Canopy (demo)", track: "31" },
        ],
        newTrack: "science",
      },
    });
    const calls = mockApp(snapshot);
    const { unmount } = showSet(snapshot);

    const names = screen
      .getAllByRole("button")
      .map((button) => button.textContent)
      .filter((text) => /Canopy|New track/.test(text ?? ""));
    expect(names).toEqual(["Canopy", "Canopy (demo)", "New track: science"]);

    fireEvent.click(screen.getByRole("button", { name: "Canopy" }));
    await waitFor(() =>
      expect(argsOf(calls, "propose_track")).toEqual([
        { set: snapshot.open?.path, track: "12" },
      ])
    );
    fireEvent.click(screen.getByRole("button", { name: "New track: science" }));
    await waitFor(() =>
      expect(argsOf(calls, "propose_track")).toEqual([
        { set: snapshot.open?.path, track: "12" },
        { set: snapshot.open?.path, track: "new" },
      ])
    );
    unmount();

    const failing = quiet({
      trackProposal: { choices: [], newTrack: "science" },
    });
    mockApp(failing, (command) => {
      if (command === "propose_track") throw "That set isn't open any more.";
    });
    showSet(failing);
    fireEvent.click(screen.getByRole("button", { name: "New track: science" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "That set isn't open any more."
    );
  });

  test("lights skyline from commit metas or live tracks and places renders above saves", () => {
    const snapshot = quiet({ renders: base.renders });
    mockApp(snapshot);
    const { container, unmount } = showSet(snapshot);

    const marks = [...container.querySelectorAll("[data-diff-bar]")].map(
      (bar) => bar.getAttribute("data-mark")
    );
    expect(marks).toEqual([null, "changed", "added", null]);
    const group = screen.getByRole("group", { name: "The set's tracks" });
    act(() => group.focus());
    expect(container.querySelector("[aria-live]")?.textContent).toBe(
      "Bass \u00b7 +EQ Eight"
    );

    const saves = screen.getByRole("heading", { name: /saves since/ });
    const band = screen.getByRole("heading", { name: /New bounce/ });
    expect(
      band.compareDocumentPosition(saves) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    unmount();

    const live = quiet({
      tracksChanged: [],
      liveTracks: [
        { kind: "audio", name: "Drums", devices: ["Drum Rack"], id: 1 },
        { kind: "midi", name: "Bass", devices: ["Operator"], id: 2 },
        { kind: "master", name: "Master", devices: [] },
        { kind: "audio", name: "Vox", devices: ["Reverb"], id: 9 },
      ],
    });
    mockApp(live);
    const second = showSet(live);
    const titles = [
      ...second.container.querySelectorAll("[data-diff-bar]"),
    ].map((bar) => bar.getAttribute("title"));
    expect(titles).toEqual(["Drums", "Bass", "Master", "Vox \u00b7 added"]);
  });

  test("surfaces Live, script, offline, and refused-push status lines accurately", () => {
    const notRunning = quiet({
      live: false,
      script: { state: "not-installed", live: null, path: null },
    });
    mockApp(notRunning);
    const first = showSet(notRunning);
    expect(screen.getByText("Live isn't running.")).toBeTruthy();
    expect(screen.queryByText(/dit script/)).toBeNull();
    first.unmount();

    const scriptOff = quiet({
      script: { state: "installed", live: null, path: "/Library/dit" },
    });
    mockApp(scriptOff);
    const second = showSet(scriptOff);
    expect(screen.getByText(/dit script isn\u2019t enabled/)).toBeTruthy();
    second.unmount();

    const refused = quiet({
      connection: "refused",
      push: {
        state: "failed",
        pending: 1,
        message: "Over the storage limit",
        progress: null,
      },
    });
    mockApp(refused);
    showSet(refused);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe(
      "projammr.example refused the push: Over the storage limit."
    );
  });

  test("generates AI commit message on demand and surfaces inline errors", async () => {
    const llmReady = quiet({
      settings: {
        ...base.settings,
        llm: {
          provider: "openrouter",
          baseUrl: "",
          model: "deepseek/deepseek-chat",
          hasApiKey: true,
          ready: true,
        },
      },
    });
    const calls = mockApp(llmReady, (command) => {
      if (command === "generate_commit_message") {
        return "added glue compression to main chords synths";
      }
    });
    const { unmount } = showSet(llmReady);

    fireEvent.click(screen.getByRole("button", { name: "Generate" }));
    await waitFor(() =>
      expect(message().value).toBe(
        "added glue compression to main chords synths"
      )
    );
    expect(argsOf(calls, "set_draft")).toContainEqual({
      set: "/Users/me/Music/science Project/science123.als",
      message: "added glue compression to main chords synths",
    });
    unmount();

    mockApp(llmReady, (command) => {
      if (command === "generate_commit_message") {
        throw "Couldn't reach the LLM endpoint: connection refused";
      }
    });
    showSet(llmReady);
    fireEvent.click(screen.getByRole("button", { name: "Generate" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Couldn't reach the LLM endpoint: connection refused"
    );
  });

  test("CommitBox uses default/lg button sizes and avoids nested role=status or spinning icons while generating", async () => {
    let finishGenerate: (value: string) => void = () => undefined;
    const llmReady = quiet({
      settings: {
        ...base.settings,
        llm: {
          provider: "openrouter",
          baseUrl: "",
          model: "deepseek/deepseek-chat",
          hasApiKey: true,
          ready: true,
        },
      },
    });
    mockApp(llmReady, (command) => {
      if (command === "generate_commit_message") {
        return new Promise<string>((resolve) => {
          finishGenerate = resolve;
        });
      }
      return undefined;
    });
    showSet(llmReady);

    const generateBtn = screen.getByRole("button", { name: "Generate" });
    const commitBtn = screen.getByRole("button", { name: /^Commit/ });
    expect(generateBtn.getAttribute("data-size")).toBe("default");
    expect(commitBtn.getAttribute("data-size")).toBe("lg");

    fireEvent.click(generateBtn);
    const pendingBtn = await screen.findByRole("button", {
      name: "Generating…",
    });
    expect(pendingBtn.querySelector('[role="status"]')).toBeNull();
    expect(pendingBtn.querySelector(".animate-spin")).toBeNull();

    await act(async () => {
      finishGenerate("tightened bass");
    });
    await waitFor(() => expect(message().value).toBe("tightened bass"));
  });

  test("adapts commit shortcut badge, Ctrl+Enter commit, and Live menu path across platforms", async () => {
    for (const spec of [
      {
        platform: "macos" as const,
        badge: "⌘↩",
        aria: "Meta+Enter",
        eventInit: { key: "Enter", metaKey: true },
        menu: /Live › Settings › Link, Tempo & MIDI/,
      },
      {
        platform: "windows" as const,
        badge: "Ctrl+Enter",
        aria: "Control+Enter",
        eventInit: { key: "Enter", ctrlKey: true },
        menu: /Options › Settings › Link, Tempo & MIDI/,
      },
      {
        platform: "linux" as const,
        badge: "Ctrl+Enter",
        aria: "Control+Enter",
        eventInit: { key: "Enter", ctrlKey: true },
        menu: /Options › Settings › Link, Tempo & MIDI/,
      },
    ]) {
      const snapshot = quiet({
        host: { platform: spec.platform },
        script: { state: "installed", live: null, path: "/path/to/dit" },
      });
      const calls = mockApp(snapshot);
      renderScreen(
        <SetScreen snapshot={snapshot} open={snapshot.open as OpenSet} />,
        "home",
        spec.platform
      );

      const commitBtn = screen.getByRole("button", { name: /^Commit/ });
      expect(commitBtn.textContent).toContain(spec.badge);
      expect(commitBtn.getAttribute("aria-keyshortcuts")).toBe(spec.aria);
      expect(screen.getByText(spec.menu)).toBeTruthy();

      fireEvent.keyDown(message(), spec.eventInit);
      await waitFor(() => expect(argsOf(calls, "commit")).toHaveLength(1));
      await teardown();
    }
  });

  test("branch picker supports keyboard navigation, refuses switch when Live holds set open, and creates validated branches", async () => {
    const snapshot = quiet();
    const calls = mockApp(snapshot, (command, args) => {
      if (command === "switch_branch") {
        throw "Close this set in Live before switching branches.";
      }
      if (command === "validate_branch_name") {
        const { name } = args as { name: string };
        if (name.includes("/")) throw "`bad/name` is not a usable branch name";
      }
    });
    const { unmount } = showSet(snapshot);

    const trigger = screen.getByRole("button", { name: "Branch main" });
    fireEvent.click(trigger);

    const listbox = await screen.findByRole("listbox", { name: "Branches" });
    const options = within(listbox).getAllByRole("option");
    expect(options.map((opt) => opt.textContent)).toEqual([
      "mainUncommitted changes",
      "alt-mix",
    ]);
    expect(
      options[0]
        ?.querySelector('[title="Uncommitted changes"]')
        ?.getAttribute("aria-hidden")
    ).toBe("true");
    expect(options[0]?.getAttribute("aria-selected")).toBe("true");
    expect(options[1]?.getAttribute("aria-selected")).toBe("false");

    // Keyboard navigation selects alt-mix and surfaces Live-open refusal inline.
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    fireEvent.keyDown(listbox, { key: "Enter" });
    await waitFor(() =>
      expect(argsOf(calls, "switch_branch")).toEqual([
        { set: snapshot.open?.path, branch: "alt-mix" },
      ])
    );
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Close this set in Live before switching branches."
    );

    // Open "New branch" creation flow, validate invalid name, then create a valid branch.
    fireEvent.click(screen.getByRole("button", { name: "New branch" }));
    const input = await screen.findByRole("textbox", {
      name: "New branch name",
    });
    fireEvent.change(input, { target: { value: "bad/name" } });
    expect((await screen.findByRole("alert")).textContent).toBe(
      "`bad/name` is not a usable branch name"
    );
    expect(
      (
        screen.getByRole("button", {
          name: "Create branch",
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);

    fireEvent.change(input, { target: { value: "dub-mix" } });
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Create branch" }));
    await waitFor(() =>
      expect(argsOf(calls, "create_branch")).toEqual([
        { set: snapshot.open?.path, name: "dub-mix" },
      ])
    );
    unmount();

    // When Live is closed, switching branches succeeds and closes the picker.
    const closed = quiet({ live: false });
    const switchCalls = mockApp(closed);
    showSet(closed);
    fireEvent.click(screen.getByRole("button", { name: "Branch main" }));
    const nextList = await screen.findByRole("listbox", { name: "Branches" });
    fireEvent.click(within(nextList).getByRole("option", { name: "alt-mix" }));
    await waitFor(() =>
      expect(argsOf(switchCalls, "switch_branch")).toEqual([
        { set: closed.open?.path, branch: "alt-mix" },
      ])
    );
    await waitFor(() =>
      expect(screen.queryByRole("listbox", { name: "Branches" })).toBeNull()
    );
  });

  test("rename proposal card accepts, declines, and surfaces refusals", async () => {
    const proposal = base.renameProposals[0]!;
    const snapshot = quiet({ renameProposals: [proposal] });
    const calls = mockApp(snapshot);
    const { unmount } = showSet(snapshot);

    expect(screen.getByRole("heading", { name: "Set renamed?" })).toBeTruthy();
    expect(screen.getByText("science122")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Keep history" }));
    await waitFor(() =>
      expect(argsOf(calls, "accept_rename")).toEqual([
        {
          repo: proposal.repo,
          oldSetId: proposal.oldSetId,
          newFile: proposal.newFile,
        },
      ])
    );

    fireEvent.click(screen.getByRole("button", { name: "Track as new set" }));
    await waitFor(() =>
      expect(argsOf(calls, "decline_rename")).toEqual([
        {
          repo: proposal.repo,
          oldSetId: proposal.oldSetId,
          newFile: proposal.newFile,
        },
      ])
    );
    unmount();

    mockApp(snapshot, (command) => {
      if (command === "accept_rename") throw "Repo is locked.";
    });
    showSet(snapshot);
    fireEvent.click(screen.getByRole("button", { name: "Keep history" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Repo is locked."
    );
  });

  test("lazily loads per-track deep diff on expand and invalidates when saves or head commit change", async () => {
    let volumeAfter = -3.0;
    const snapshot = quiet();
    const calls = mockApp(snapshot, (command) => {
      if (command === "get_deep_diff") {
        return {
          tracks: [
            {
              id: 2,
              name: "Bass",
              kind: "midi",
              status: "changed",
              mixer: {
                volumeDb: { from: -6.0, to: volumeAfter },
                sends: [],
              },
              devices: [],
              clips: [],
              automation: [],
            },
          ],
          sections: [],
          samplesReplaced: [],
          truncated: false,
        };
      }
      return undefined;
    });
    const { rerender } = showSet(snapshot);

    // Lazy: get_deep_diff is not invoked until the user expands a changed track.
    expect(argsOf(calls, "get_deep_diff")).toHaveLength(0);

    const changedRegion = screen.getByRole("region", {
      name: "Changed tracks",
    });
    const bassToggle = within(changedRegion).getByRole("button", {
      name: /Bass/,
    });
    expect(bassToggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(bassToggle);

    expect(await screen.findByText("-6.0 dB \u2192 -3.0 dB")).toBeTruthy();
    expect(argsOf(calls, "get_deep_diff")).toHaveLength(1);

    // New save id invalidates and refetches while expanded.
    volumeAfter = -1.5;
    const nextSave = quiet({
      saves: [
        { ...snapshot.saves[0]!, id: "save-new-id" },
        ...snapshot.saves.slice(1),
      ],
    });
    rerender(
      <Chrome nav="home">
        <SetScreen snapshot={nextSave} open={nextSave.open as OpenSet} />
      </Chrome>
    );
    expect(await screen.findByText("-6.0 dB \u2192 -1.5 dB")).toBeTruthy();
    expect(argsOf(calls, "get_deep_diff")).toHaveLength(2);

    // With no uncommitted saves (or no head commit), the disclosure list is omitted.
    const clean = quiet({ saves: [], tracksChanged: [] });
    rerender(
      <Chrome nav="home">
        <SetScreen snapshot={clean} open={clean.open as OpenSet} />
      </Chrome>
    );
    expect(
      screen.queryByRole("heading", { name: "Changed tracks" })
    ).toBeNull();
  });

  test("shows untracked guidance and Track this project action instead of Nothing to commit", async () => {
    const baseSnapshot = quiet();
    const calls = mockApp(baseSnapshot);

    const projectUntracked = quiet({
      open: {
        ...(baseSnapshot.open as OpenSet),
        path: "/Users/me/Music/New Idea Project/New Idea.als",
        name: "New Idea",
        repo: null,
        branch: null,
        webPath: null,
        track: null,
        untracked: {
          kind: "project-folder",
          folder: "/Users/me/Music/New Idea Project",
          name: "New Idea Project",
        },
      },
      saves: [],
      lastCommit: null,
    });
    const { rerender } = showSet(projectUntracked);

    expect(screen.queryByText("Nothing to commit")).toBeNull();
    expect(screen.getByText(/isn\u2019t tracked/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Track this project" }));
    await waitFor(() =>
      expect(argsOf(calls, "track_folder")).toEqual([
        { folder: "/Users/me/Music/New Idea Project" },
      ])
    );

    // Nested inside a subfolder of an already-tracked repo explains where to move it.
    const nested = quiet({
      open: {
        ...(baseSnapshot.open as OpenSet),
        path: "/Users/me/Music/hold on to now! Project/hold on to NEW Project/hold on to NEW.als",
        name: "hold on to NEW",
        repo: null,
        branch: null,
        webPath: null,
        track: null,
        untracked: {
          kind: "nested-in-repo",
          repo: "/Users/me/Music/hold on to now! Project",
          name: "hold on to now! Project",
        },
      },
      saves: [],
      lastCommit: null,
    });
    rerender(
      <Chrome nav="home">
        <SetScreen snapshot={nested} open={nested.open as OpenSet} />
      </Chrome>
    );
    expect(screen.queryByText("Nothing to commit")).toBeNull();
    expect(
      screen.getByText(/inside a subfolder of hold on to now! Project/i)
    ).toBeTruthy();

    // Direct child waiting for first save shows waiting line, hidden while a rename proposal is active.
    const pendingSave = quiet({
      open: {
        ...(baseSnapshot.open as OpenSet),
        path: "/Users/me/Music/science Project/New.als",
        name: "New",
        repo: null,
        branch: null,
        webPath: null,
        track: null,
        untracked: {
          kind: "pending-first-save",
          repo: "/Users/me/Music/science Project",
          name: "science Project",
        },
      },
      saves: [],
      lastCommit: null,
    });
    rerender(
      <Chrome nav="home">
        <SetScreen snapshot={pendingSave} open={pendingSave.open as OpenSet} />
      </Chrome>
    );
    expect(screen.getByText(/Waiting for first save/i)).toBeTruthy();

    const withRename = {
      ...pendingSave,
      renameProposals: [
        {
          repo: "/Users/me/Music/science Project",
          oldSetId: "a1b2c3d4",
          oldFile: "/Users/me/Music/science Project/Old.als",
          newFile: "/Users/me/Music/science Project/New.als",
          oldName: "Old",
          newName: "New",
          confidence: 0.94,
        },
      ],
    };
    rerender(
      <Chrome nav="home">
        <SetScreen snapshot={withRename} open={withRename.open as OpenSet} />
      </Chrome>
    );
    expect(screen.queryByText(/Waiting for first save/i)).toBeNull();

    // Outside any project folder shows plain Not tracked guidance.
    const outside = quiet({
      open: {
        ...(baseSnapshot.open as OpenSet),
        path: "/Users/me/Desktop/jam.als",
        name: "jam",
        repo: null,
        branch: null,
        webPath: null,
        track: null,
        untracked: { kind: "outside-project" },
      },
      saves: [],
      lastCommit: null,
    });
    rerender(
      <Chrome nav="home">
        <SetScreen snapshot={outside} open={outside.open as OpenSet} />
      </Chrome>
    );
    expect(screen.queryByText("Nothing to commit")).toBeNull();
    expect(screen.getByText("Not tracked")).toBeTruthy();
  });
});
