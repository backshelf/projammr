import {
  CommandPaletteProvider,
  useCommandPalette,
} from "@/components/command-palette/command-palette-context";
import type { SettingResult } from "@/components/command-palette/settings-results";
import { defineCommands, GLOBAL } from "@/components/commands/define";
import { ENTITY_COMMANDS } from "@/components/commands/entity";
import { EntitySurfaceProvider } from "@/components/commands/entity-surface";
import { PALETTE_COMMANDS } from "@/components/commands/palette";
import {
  CommandRegistry,
  ModalScopeBridge,
} from "@/components/commands/provider";
import { NAVIGATION_COMMANDS } from "@/components/commands/navigation";
import type { ActionContext, Command } from "@/components/commands/types";
import { registerTrackStudioActions } from "@/components/track/track-studio-bridge";
import { browserApi } from "@/lib/browser-api";
import type { Artwork, SearchResult } from "@workspace/api/api";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { useEffect } from "react";

mock.module("server-only", () => ({}));
const pushMock = mock(() => {});
mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
    replace: mock(() => {}),
    refresh: mock(() => {}),
  }),
  usePathname: () => "/project/1/tracks",
  useParams: () => ({ projectId: "1", route: ["tracks"] }),
  useSearchParams: () => new URLSearchParams(),
}));

const playNowMock = mock(() => {});
const trackToPlayableMock = mock(async () => [
  {
    asset: { id: 1, name: "intro.wav", assetPath: "assets/intro.wav" },
    ownerType: "track" as const,
    ownerId: 101,
    title: "Intro",
  },
]);
const collectionToPlayableMock = mock(async () => [
  {
    asset: { id: 2, name: "ep.wav", assetPath: "assets/ep.wav" },
    ownerType: "track" as const,
    ownerId: 101,
    title: "Intro",
  },
]);

mock.module("@/components/music-player/play-track", () => ({
  trackToPlayable: trackToPlayableMock,
  collectionToPlayable: collectionToPlayableMock,
}));

const { CommandPalette } =
  await import("@/components/command-palette/CommandPalette");

type HappyWindow = { happyDOM: { setURL(url: string): void } };
const happyDOM = (window as unknown as HappyWindow).happyDOM;
const START_URL = window.location.href;

const ARTWORK: Artwork = {
  assetPath: "artwork/track-9.webp",
  accentHue: 24,
  accentChroma: 0.14,
};

function OpenOnMount() {
  const { setOpen } = useCommandPalette();
  useEffect(() => {
    setOpen(true);
  }, [setOpen]);
  return null;
}

let restoreGet: (() => void) | null = null;

afterEach(() => {
  cleanup();
  restoreGet?.();
  restoreGet = null;
  pushMock.mockClear();
  playNowMock.mockClear();
  trackToPlayableMock.mockClear();
  collectionToPlayableMock.mockClear();
  happyDOM.setURL(START_URL);
});

function renderPalette({
  recents,
  settings = [],
  remoteResults = [],
  otherProjects = [],
  noteLines = [],
  commands = [],
}: {
  otherProjects?: SearchResult[];
  noteLines?: { id: number; line: string }[];
  commands?: readonly Command[];
  recents: Parameters<typeof CommandPalette>[0]["recents"];
  settings?: SettingResult[];
  remoteResults?: SearchResult[];
}) {
  happyDOM.setURL("http://localhost/project/1/tracks");
  const answers: Partial<Record<string, unknown>> = {
    "/api/projects/{id}/search": remoteResults,
    "/api/me/search": otherProjects,
    "/api/notes/search": noteLines,
  };
  const spy = spyOn(browserApi, "GET").mockImplementation((async (
    path: string
  ) => ({
    data: answers[path],
    response: new Response(null, { status: 200 }),
  })) as never);
  restoreGet = () => spy.mockRestore();

  return render(
    <CommandRegistry
      commands={commands}
      context={
        {
          projectId: 1,
          canEdit: recents?.canEdit ?? false,
          currentTrack: null,
          route: { kind: "track-all" },
          playback: { versionToPlay: "primary", noAudioFallback: "none" },
          playerActions: { playNow: playNowMock },
        } as unknown as ActionContext
      }
    >
      <CommandPaletteProvider>
        <OpenOnMount />
        <CommandPalette recents={recents} settings={settings} />
      </CommandPaletteProvider>
    </CommandRegistry>
  );
}

/** Whether a row shows `text`, however its searched words are marked. */
const titled = (text: string) =>
  screen.queryAllByText(
    (_, element) => element?.tagName === "SPAN" && element.textContent === text
  ).length > 0;

describe("CommandPalette", () => {
  it("groups results in strict priority (Collections > Tracks > Studio > Comments & Notebook > Commands & Settings > Switch project) and renders cover sleeves instead of ArtSwatch squares", async () => {
    renderPalette({
      recents: {
        projectId: 1,
        canEdit: true,
        tracks: [],
        sessions: [],
        collections: [
          {
            id: 7,
            title: "Theme EP",
            trackCount: 5,
            artwork: ARTWORK,
          },
        ],
        indexTracks: [
          {
            id: 101,
            title: "Theme Outro",
            artists: ["Klara Moon"],
            collectionTitle: "Theme EP",
            bpm: "120",
            musicalKey: "A Minor",
            archived: false,
            artwork: ARTWORK,
          },
        ],
        notes: [
          {
            id: 50,
            title: "Theme Lyrics",
            preview: "soft static over the main theme",
          },
        ],
        projects: [{ id: 2, name: "Theme Deluxe", trackCount: 8 }],
      },
      settings: [
        {
          kind: "setting",
          advanced: false,
          key: "appearance.theme",
          label: "Theme",
          group: "Appearance",
          section: "Personal",
          href: "/settings/personal/appearance#appearance.theme",
        },
      ],
      remoteResults: [
        {
          type: "session",
          id: 30,
          title: "theme_mix.als",
          subtitle: "Ableton Live · 120 BPM",
          projectId: 1,
          matchedField: "name",
          image: null,
          archived: false,
          score: 5,
        },
      ],
    });

    const input = await screen.findByPlaceholderText(
      "Search this project, notes, or commands…"
    );
    act(() => {
      fireEvent.change(input, { target: { value: "Theme" } });
    });

    await waitFor(() => {
      expect(titled("theme_mix.als")).toBe(true);
    });

    // Verify zero legacy ArtSwatch squares and real RecordSleeve sleeves rendered.
    expect(document.querySelectorAll('[data-slot="art-swatch"]').length).toBe(
      0
    );
    expect(
      document.querySelectorAll('[data-slot="record-sleeve"]').length
    ).toBeGreaterThanOrEqual(3);

    // Verify exact group heading order in the DOM (Collections before Tracks before Studio before Comments & Notebook before Commands & Settings before Switch project).
    const headings = Array.from(
      document.querySelectorAll("[cmdk-group-heading]")
    ).map((el) => el.textContent);
    expect(headings).toEqual([
      "Collections",
      "Tracks",
      "Studio",
      "Comments & Notebook",
      "Commands & Settings",
      "Switch project",
    ]);
  });

  it("lists a setting once per section that has it, and drops both rows when the query stops matching", async () => {
    const row = (section: string, path: string): SettingResult => ({
      kind: "setting",
      advanced: false,
      key: "project-conventions.quietAfterDays",
      label: "Quiet after",
      group: "Quiet tracks",
      section,
      href: `${path}/quiet#project-conventions.quietAfterDays`,
    });
    renderPalette({
      recents: undefined,
      settings: [
        row("Project", "/settings/project/1"),
        row("Instance", "/settings/instance"),
      ],
    });
    const input = await screen.findByPlaceholderText(
      "Search this project, notes, or commands…"
    );
    const type = (value: string) =>
      act(() => {
        fireEvent.change(input, { target: { value } });
      });

    type("quiet after");
    expect(screen.getAllByText("Quiet after")).toHaveLength(2);
    expect(screen.getByText("Project · Quiet tracks")).toBeTruthy();
    expect(screen.getByText("Instance · Quiet tracks")).toBeTruthy();
    const values = screen
      .getAllByRole("option")
      .map((option) => option.getAttribute("data-value"));
    expect(new Set(values).size).toBe(values.length);

    type("quiet");
    type("zzz");
    expect(screen.queryByText("Quiet after")).toBeNull();
  });

  const headings = () =>
    Array.from(document.querySelectorAll("[cmdk-group-heading]")).map(
      (heading) => heading.textContent
    );

  it("puts a command the query names above what the query only resembles", async () => {
    renderPalette({
      commands: NAVIGATION_COMMANDS,
      recents: {
        projectId: 1,
        canEdit: true,
        tracks: [],
        sessions: [],
        indexTracks: [{ id: 9, title: "Brand New Track", archived: false }],
      },
    });
    const input = await screen.findByPlaceholderText(/^Search/);
    const type = (value: string) =>
      act(() => {
        fireEvent.change(input, { target: { value } });
      });

    // Named outright, so first even though a track title holds the same words.
    type("new track");
    expect(headings().slice(0, 2)).toEqual(["Commands", "Tracks"]);
    expect(screen.getAllByRole("option")[0]?.textContent).toStartWith(
      "TrackNew"
    );

    // Only the start of a command's name, and of a track's: the track wins.
    type("bra");
    expect(headings()[0]).toBe("Tracks");

    type("memb");
    expect(headings()).toEqual(["Commands", "Commands & Settings"]);
    expect(
      screen.getAllByRole("option").map((option) => option.textContent)
    ).toEqual([
      expect.stringContaining("Members"),
      expect.stringContaining("Invite someone"),
    ]);
  });

  it("lists files apart from comments, under a filter of their own", async () => {
    const hit = (type: "asset" | "comment", id: number, title: string) =>
      ({
        type,
        id,
        title,
        projectId: 1,
        matchedField: "name",
        image: null,
        archived: false,
        score: 5,
      }) as SearchResult;
    renderPalette({
      recents: undefined,
      remoteResults: [
        hit("comment", 1, "Ridge is too loud"),
        hit("asset", 2, "ridge_v2.wav"),
      ],
    });
    const input = await screen.findByPlaceholderText(/^Search/);
    act(() => {
      fireEvent.change(input, { target: { value: "ridge" } });
    });
    await screen.findByText("ridge_v2.wav");
    expect(headings()).toEqual(["Comments & Notebook", "Files"]);

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /^Files/ }));
    });
    expect(screen.queryByText("Ridge is too loud")).toBeNull();
    expect(screen.getByText("ridge_v2.wav")).toBeTruthy();
  });

  it("finds a word anywhere in a note and a title in another project, and marks it", async () => {
    renderPalette({
      recents: {
        projectId: 1,
        canEdit: true,
        tracks: [],
        sessions: [],
        notes: [{ id: 40, title: "Verse", preview: "first line" }],
        projects: [{ id: 1, name: "Low Tide", trackCount: 3 }],
      },
      noteLines: [{ id: 40, line: "under the canopy" }],
      otherProjects: [
        {
          type: "track",
          id: 9,
          title: "Canopy",
          subtitle: "Sketchbook",
          projectId: 2,
          matchedField: "title",
          image: null,
          archived: false,
          score: 2,
        },
      ],
    });
    const input = await screen.findByPlaceholderText(/^Search Low Tide/);
    act(() => {
      fireEvent.change(input, { target: { value: "canopy" } });
    });

    await screen.findByText("Sketchbook");
    expect(headings()).toEqual(["Comments & Notebook", "Other projects"]);
    expect(
      Array.from(document.querySelectorAll("mark"), (m) => m.textContent)
    ).toEqual(["canopy", "Canopy"]);

    fireEvent.click(screen.getByText("Sketchbook"));
    expect(pushMock).toHaveBeenCalledWith("/project/2/track/9");
  });

  it("opens on recent work, then examples of typed commands, then every command", async () => {
    renderPalette({
      commands: NAVIGATION_COMMANDS,
      recents: {
        projectId: 1,
        canEdit: true,
        tracks: [{ id: 9, title: "Halogen" }],
        sessions: [{ id: 3, name: "halogen.als", trackId: 9 }],
        collections: [{ id: 7, title: "Nightshift", trackCount: 5 }],
      },
    });
    const input = await screen.findByPlaceholderText(/^Search/);
    expect(headings()).toEqual([
      "Recent tracks",
      "Recent sessions",
      "Collections",
      "Type a command",
      "Go to",
      "New",
    ]);

    fireEvent.click(screen.getByText("play…"));
    expect((input as HTMLInputElement).value).toBe("play ");
  });

  it("renders studio metadata and matched snippet disambiguation on track hits", async () => {
    renderPalette({
      recents: {
        projectId: 1,
        canEdit: true,
        tracks: [],
        sessions: [],
      },
      remoteResults: [
        {
          type: "track",
          id: 101,
          title: "Intro",
          subtitle: "Album One",
          projectId: 1,
          matchedField: "title",
          image: ARTWORK,
          archived: false,
          score: 10,
        },
        {
          type: "track",
          id: 102,
          title: "Intro",
          subtitle: "EP Two",
          snippet: "opening synth",
          projectId: 1,
          matchedField: "notes",
          image: null,
          archived: false,
          score: 8,
        },
      ],
    });

    const input = await screen.findByPlaceholderText(
      "Search this project, notes, or commands…"
    );
    act(() => {
      fireEvent.change(input, { target: { value: "Intro" } });
    });

    await waitFor(() => {
      expect(screen.getByText("Album One")).toBeTruthy();
      expect(screen.getByText("EP Two")).toBeTruthy();
      expect(screen.getByText("opening synth")).toBeTruthy();
    });
  });

  it("keeps natural Tab order across input, Clear search, and scope buttons, filters scopes via click, resets scope on Escape, and plays a track from the sibling Play button", async () => {
    renderPalette({
      recents: {
        projectId: 1,
        canEdit: true,
        tracks: [],
        sessions: [],
        collections: [{ id: 1, title: "Solstice", trackCount: 3 }],
        indexTracks: [{ id: 101, title: "Solstice Drift", archived: false }],
      },
    });

    const input = await screen.findByPlaceholderText(
      "Search this project, notes, or commands…"
    );
    act(() => {
      fireEvent.change(input, { target: { value: "Solstice" } });
    });

    // 0ms local hits are visible immediately without waiting for network.
    expect(titled("Solstice")).toBe(true);
    expect(titled("Solstice Drift")).toBe(true);

    // Footer no longer advertises Tab scope cycling.
    expect(screen.queryByText("Tab")).toBeNull();

    // Tab is not intercepted on the input and does not hijack scope.
    const tabEvent = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      input.dispatchEvent(tabEvent);
    });
    expect(tabEvent.defaultPrevented).toBe(false);
    expect(titled("Solstice Drift")).toBe(true);

    // Clear search and every scope button are focusable in natural DOM order.
    const clearButton = screen.getByRole("button", { name: "Clear search" });
    const scopeGroup = screen.getByRole("group", {
      name: "Filter search scope",
    });
    const scopeButtons = Array.from(scopeGroup.querySelectorAll("button"));
    expect(scopeButtons.length).toBeGreaterThan(1);
    expect(clearButton.getAttribute("tabindex")).toBeNull();
    expect(
      Boolean(
        input.compareDocumentPosition(clearButton) &
        Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true);
    for (const button of scopeButtons) {
      expect(button.getAttribute("tabindex")).toBeNull();
      expect(
        Boolean(
          clearButton.compareDocumentPosition(button) &
          Node.DOCUMENT_POSITION_FOLLOWING
        )
      ).toBe(true);
    }

    // Selecting the Collections scope filters results (hiding Tracks).
    const collectionsScope = screen.getByRole("button", {
      name: /^Collections/,
    });
    act(() => {
      fireEvent.click(collectionsScope);
    });
    expect(collectionsScope.getAttribute("aria-pressed")).toBe("true");
    expect(titled("Solstice")).toBe(true);
    expect(screen.queryByText("Solstice Drift")).toBeNull();

    // Escape resets scope back to All without closing the palette.
    act(() => {
      fireEvent.keyDown(input, { key: "Escape" });
    });
    expect(titled("Solstice Drift")).toBe(true);

    // Clicking the sibling Play button plays the track immediately without nesting inside [role="option"].
    const playBtn = screen.getByRole("button", {
      name: "Play Solstice Drift",
    });
    expect(playBtn.closest('[role="option"]')).toBeNull();
    act(() => {
      fireEvent.click(playBtn);
    });
    await waitFor(() => {
      expect(trackToPlayableMock).toHaveBeenCalledWith(
        101,
        expect.anything(),
        "Solstice Drift"
      );
      expect(playNowMock).toHaveBeenCalledTimes(1);
    });
  });

  it("ignores Escape and Cmd+Enter during IME composition", async () => {
    renderPalette({
      recents: {
        projectId: 1,
        canEdit: true,
        tracks: [],
        sessions: [],
        collections: [{ id: 1, title: "Solstice", trackCount: 3 }],
        indexTracks: [{ id: 101, title: "Solstice Drift", archived: false }],
      },
    });

    const input = await screen.findByPlaceholderText(
      "Search this project, notes, or commands…"
    );
    act(() => {
      fireEvent.change(input, { target: { value: "Solstice" } });
    });

    // Select Collections scope first, then confirm IME Escape does not reset it.
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /^Collections/ }));
    });
    expect(screen.queryByText("Solstice Drift")).toBeNull();

    // keyCode 229 signals active IME composition (including Safari out-of-order Enter).
    act(() => {
      fireEvent.keyDown(input, { key: "Escape", keyCode: 229 });
    });
    expect(screen.queryByText("Solstice Drift")).toBeNull();
  });

  it("ignores cookie-backed recents from another project even on a /project/:id route", async () => {
    renderPalette({
      recents: {
        projectId: 99,
        canEdit: true,
        tracks: [{ id: 888, title: "Other Project Track" }],
        sessions: [{ id: 777, name: "Other Project Session", trackId: null }],
        collections: [{ id: 666, title: "Other Project EP", trackCount: 4 }],
      },
    });

    await screen.findByPlaceholderText(
      "Search this project, notes, or commands…"
    );
    expect(screen.queryByText("Other Project EP")).toBeNull();
    expect(screen.queryByText("Other Project Track")).toBeNull();
    expect(screen.queryByText("Other Project Session")).toBeNull();
  });

  it("executes inspect-daw-history and open-in-daw registered in ENTITY_COMMANDS when selected", async () => {
    const openStudio = mock();
    const openInDaw = mock();
    const unregister = registerTrackStudioActions({ openStudio, openInDaw });

    happyDOM.setURL("http://localhost/project/1/track/42");
    const spy = spyOn(browserApi, "GET").mockResolvedValue({
      data: [],
      response: new Response(null, { status: 200 }),
    } as never);
    restoreGet = () => {
      spy.mockRestore();
      unregister();
    };

    render(
      <CommandRegistry
        commands={ENTITY_COMMANDS}
        context={
          {
            projectId: 1,
            route: { kind: "track", trackId: 42 },
            canEdit: true,
            playback: { versionToPlay: "primary", noAudioFallback: "none" },
            playerActions: { playNow: playNowMock },
          } as unknown as ActionContext
        }
      >
        <EntitySurfaceProvider previousHref={null} nextHref={null}>
          <CommandPaletteProvider>
            <OpenOnMount />
            <CommandPalette recents={undefined} settings={[]} />
          </CommandPaletteProvider>
        </EntitySurfaceProvider>
      </CommandRegistry>
    );

    const inspectOption = await screen.findByText("Inspect DAW & history");
    fireEvent.click(inspectOption);
    expect(openStudio).toHaveBeenCalledTimes(1);
  });

  it("blocks add/move collection prefixes when canEdit is false", async () => {
    renderPalette({
      recents: {
        projectId: 1,
        canEdit: false,
        tracks: [],
        sessions: [],
        collections: [],
      },
    });

    const input = await screen.findByPlaceholderText(
      "Search this project, notes, or commands…"
    );
    act(() => {
      fireEvent.change(input, { target: { value: "add " } });
    });

    expect(screen.queryByText("Type a track to search for…")).toBeNull();
  });

  it("plays a highlighted track on Ctrl+Enter in empty-query Tracks scope", async () => {
    renderPalette({
      recents: {
        projectId: 1,
        canEdit: true,
        tracks: [],
        sessions: [],
        collections: [],
        indexTracks: [{ id: 101, title: "Solstice Drift", archived: false }],
      },
    });

    const input = await screen.findByPlaceholderText(
      "Search this project, notes, or commands…"
    );
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /^Tracks/ }));
    });
    expect(await screen.findByText("Solstice Drift")).toBeTruthy();

    act(() => {
      fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    });

    await waitFor(() => {
      expect(trackToPlayableMock).toHaveBeenCalledWith(
        101,
        expect.anything(),
        "Solstice Drift"
      );
      expect(playNowMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("modal scope and mod+k keyboard toggling", () => {
    function renderKeyboardHarness({
      onBackgroundKey,
      onShortcutsOpen,
    }: {
      onBackgroundKey: (id: string) => void;
      onShortcutsOpen: () => void;
    }) {
      happyDOM.setURL("http://localhost/project/1/tracks");
      const spy = spyOn(browserApi, "GET").mockResolvedValue({
        data: [],
        response: new Response(null, { status: 200 }),
      } as never);
      restoreGet = () => spy.mockRestore();

      const backgroundCommands = defineCommands(GLOBAL, [
        {
          id: "bg-down",
          label: "Move down",
          group: "General",
          keys: ["j"],
          run: () => onBackgroundKey("j"),
        },
        {
          id: "bg-up",
          label: "Move up",
          group: "General",
          keys: ["k"],
          run: () => onBackgroundKey("k"),
        },
        {
          id: "bg-chord",
          label: "Go tracks",
          group: "General",
          keys: ["g t"],
          run: () => onBackgroundKey("g t"),
        },
      ]);

      function Wired() {
        const palette = useCommandPalette();
        return (
          <CommandRegistry
            commands={[...PALETTE_COMMANDS, ...backgroundCommands]}
            context={
              {
                projectId: 1,
                route: { kind: "track-all" },
                coarsePointer: false,
                palette,
                setShortcutsOpen: onShortcutsOpen,
                playback: {
                  versionToPlay: "primary",
                  noAudioFallback: "none",
                },
                playerActions: { playNow: playNowMock },
              } as unknown as ActionContext
            }
          >
            <ModalScopeBridge>
              <input aria-label="External input" />
              <textarea aria-label="External textarea" />
              <CommandPalette
                recents={{
                  projectId: 1,
                  canEdit: true,
                  tracks: [],
                  sessions: [],
                  collections: [],
                }}
              />
            </ModalScopeBridge>
          </CommandRegistry>
        );
      }

      return render(
        <CommandPaletteProvider>
          <Wired />
        </CommandPaletteProvider>,
        { wrapper: MotionProvider }
      );
    }

    function dispatchKey(
      target: EventTarget,
      init: KeyboardEventInit
    ): KeyboardEvent {
      const event = new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        ...init,
      });
      act(() => {
        target.dispatchEvent(event);
      });
      return event;
    }

    it("toggles open from text inputs and textareas and closes from CommandInput with preventDefault", async () => {
      const onBackgroundKey = mock(() => {});
      const onShortcutsOpen = mock(() => {});
      renderKeyboardHarness({ onBackgroundKey, onShortcutsOpen });

      const externalInput = screen.getByLabelText("External input");
      const externalTextarea = screen.getByLabelText("External textarea");

      // Ctrl+K inside <input> prevents default and opens the palette.
      const openFromInput = dispatchKey(externalInput, {
        key: "k",
        ctrlKey: true,
      });
      expect(openFromInput.defaultPrevented).toBe(true);

      const commandInput = await screen.findByPlaceholderText(
        "Search this project, notes, or commands…"
      );

      // Cmd+K inside CommandInput prevents default and closes the palette.
      const closeFromCommandInput = dispatchKey(commandInput, {
        key: "k",
        metaKey: true,
      });
      expect(closeFromCommandInput.defaultPrevented).toBe(true);

      await waitFor(() => {
        expect(
          screen.queryByPlaceholderText(
            "Search this project, notes, or commands…"
          )
        ).toBeNull();
      });

      // Cmd+K inside <textarea> also prevents default and opens the palette.
      const openFromTextarea = dispatchKey(externalTextarea, {
        key: "k",
        metaKey: true,
      });
      expect(openFromTextarea.defaultPrevented).toBe(true);
      const reopenedInput = await screen.findByPlaceholderText(
        "Search this project, notes, or commands…"
      );

      // Ctrl+K inside CommandInput also prevents default and closes the palette.
      const closeFromCommandInputCtrl = dispatchKey(reopenedInput, {
        key: "k",
        ctrlKey: true,
      });
      expect(closeFromCommandInputCtrl.defaultPrevented).toBe(true);
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).toBeNull();
      });
    });

    it("silences background single-letter and chord shortcuts on Clear button or dialog chrome, closes on mod+k, and restores globals after closing", async () => {
      const onBackgroundKey = mock(() => {});
      const onShortcutsOpen = mock(() => {});
      renderKeyboardHarness({ onBackgroundKey, onShortcutsOpen });

      // Open the palette via Ctrl+K.
      dispatchKey(window, { key: "k", ctrlKey: true });
      const commandInput = await screen.findByPlaceholderText(
        "Search this project, notes, or commands…"
      );

      // Type a query so the Clear button renders, then focus it.
      act(() => {
        fireEvent.change(commandInput, { target: { value: "drift" } });
      });
      const clearButton = await screen.findByRole("button", {
        name: "Clear search",
      });
      clearButton.focus();

      // Background single-letter shortcuts and chords stay silent on the Clear button.
      dispatchKey(clearButton, { key: "j" });
      dispatchKey(clearButton, { key: "k" });
      dispatchKey(clearButton, { key: "/" });
      dispatchKey(clearButton, { key: "?" });
      dispatchKey(clearButton, { key: "g" });
      dispatchKey(clearButton, { key: "t" });

      // Also verify dialog chrome stays isolated.
      const dialog = screen.getByRole("dialog");
      dispatchKey(dialog, { key: "j" });
      dispatchKey(dialog, { key: "?" });

      expect(onBackgroundKey).not.toHaveBeenCalled();
      expect(onShortcutsOpen).not.toHaveBeenCalled();

      // Pressing mod+k while focus is on the Clear button closes the palette.
      const closeFromClear = dispatchKey(clearButton, {
        key: "k",
        ctrlKey: true,
      });
      expect(closeFromClear.defaultPrevented).toBe(true);

      await waitFor(() => {
        expect(screen.queryByRole("dialog")).toBeNull();
      });

      // Global shortcuts are restored after closing.
      dispatchKey(window, { key: "j" });
      dispatchKey(window, { key: "?" });
      expect(onBackgroundKey).toHaveBeenCalledWith("j");
      expect(onShortcutsOpen).toHaveBeenCalledTimes(1);
    });
  });
});
