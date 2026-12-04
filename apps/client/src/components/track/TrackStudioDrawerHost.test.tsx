import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { useMemo, useState } from "react";
import { ENTITY_COMMANDS } from "@/components/commands/entity";
import { EntitySurfaceProvider } from "@/components/commands/entity-surface";
import { PALETTE_COMMANDS } from "@/components/commands/palette";
import {
  CommandRegistry,
  ShortcutsOverlayContext,
} from "@/components/commands/provider";
import type { ActionContext } from "@/components/commands/types";
import { ShortcutsOverlay } from "@/components/hotkeys/ShortcutsOverlay";
import type { GetTrack } from "@workspace/api/api";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import type { KeymapOverrides } from "@workspace/ui/lib/keymap";

let currentSearch = "";

mock.module("next/navigation", () => ({
  useRouter: () => ({
    replace: mock(),
    push: mock(),
    refresh: mock(),
  }),
  usePathname: () => "/project/5/track/10",
  useSearchParams: () => new URLSearchParams(currentSearch),
}));

// Simulate the lazy drawer chunk not having loaded yet.
mock.module("next/dynamic", () => ({
  default: () => () => null,
}));

const { TrackStudioDrawerHost } = await import("./TrackStudioDrawerHost");

const STUDIO_PROP: GetTrack["studio"] = {
  sessionCount: 1,
  commitCount: 1,
  saveCount: 3,
  lastSaveAt: "2026-09-14T10:00:00.000Z",
  openOn: null,
  openSessionId: null,
  mainSession: {
    id: 812,
    name: "Midnight_v4.als",
    daw: "ableton",
    dawName: "Ableton Live",
    dawVersion: "Live 12.1",
    repoId: 3,
    main: true,
  },
};

const COMMANDS = [...PALETTE_COMMANDS, ...ENTITY_COMMANDS];

function Harness({
  onTrackPage = true,
  overrides,
}: {
  onTrackPage?: boolean;
  overrides?: KeymapOverrides;
}) {
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const context = useMemo(
    () =>
      ({
        coarsePointer: false,
        setShortcutsOpen,
        router: { push: mock() },
      }) as unknown as ActionContext,
    []
  );

  return (
    <MotionProvider>
      <ShortcutsOverlayContext
        value={{ open: shortcutsOpen, setOpen: setShortcutsOpen }}
      >
        <CommandRegistry
          commands={COMMANDS}
          context={context}
          overrides={overrides}
        >
          <ShortcutsOverlay />
          {onTrackPage && (
            <EntitySurfaceProvider previousHref={null} nextHref={null}>
              <TrackStudioDrawerHost
                projectId={5}
                trackId={10}
                trackTitle="Nightfall"
                studio={STUDIO_PROP}
                canEdit={true}
                viewerId="u1"
              />
            </EntitySurfaceProvider>
          )}
        </CommandRegistry>
      </ShortcutsOverlayContext>
    </MotionProvider>
  );
}

afterEach(() => {
  cleanup();
  currentSearch = "";
});

describe("TrackStudioDrawerHost hotkey registration", () => {
  it("opens Track Studio on w before the lazy drawer chunk loads and respects keybinding overrides", () => {
    const historyUrls: string[] = [];
    const origReplaceState = window.history.replaceState.bind(window.history);
    window.history.replaceState = ((
      data: unknown,
      unused: string,
      url?: string | URL | null
    ) => {
      if (typeof url === "string") historyUrls.push(url);
      origReplaceState(data, unused, url);
    }) as typeof window.history.replaceState;

    try {
      const { rerender } = render(<Harness />);

      act(() => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "w" }));
      });
      expect(historyUrls).toEqual([
        "/project/5/track/10?studio=overview&session=812",
      ]);

      // Rebinding `toggle-track-studio` to `shift+w` disables `w` and activates `shift+w`.
      historyUrls.length = 0;
      rerender(<Harness overrides={{ "toggle-track-studio": ["shift+w"] }} />);

      act(() => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "w" }));
      });
      expect(historyUrls).toEqual([]);

      act(() => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", { key: "W", shiftKey: true })
        );
      });
      expect(historyUrls).toEqual([
        "/project/5/track/10?studio=overview&session=812",
      ]);
    } finally {
      window.history.replaceState = origReplaceState;
    }
  });

  it("lists Toggle Track Studio in ShortcutsOverlay as available on a track page and unavailable off it", async () => {
    const { rerender } = render(<Harness onTrackPage={true} />);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "?" }));
    });
    await waitFor(() =>
      expect(
        screen.getByRole("dialog", { name: "Keyboard shortcuts" })
      ).toBeTruthy()
    );

    const onTrackRow = screen.getByText("Toggle Track Studio").closest("li");
    expect(onTrackRow).not.toBeNull();
    expect(onTrackRow?.getAttribute("data-available")).toBe("true");
    expect(onTrackRow?.textContent).toContain("W");

    rerender(<Harness onTrackPage={false} />);
    await waitFor(() => {
      const offTrackRow = screen.getByText("Toggle Track Studio").closest("li");
      expect(offTrackRow?.getAttribute("data-available")).toBe("false");
    });
  });
});
