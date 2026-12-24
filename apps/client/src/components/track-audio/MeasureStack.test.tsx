import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { PlayerStoreContext } from "@/components/music-player/player-hooks";
import type {
  PlayerActions,
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import { TooltipProvider } from "@workspace/ui/components/tooltip";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import type { ComponentProps } from "react";
import type { TrackAudioDiff } from "@workspace/api/api";

const getMeasure = mock(async (_id: number, measure: string) =>
  measure === "clipping" ? [] : [-18, -14, -12]
);
const getDiff = mock(
  async (fromId: number, toId: number): Promise<TrackAudioDiff> => ({
    fromId,
    toId,
    aligned: true,
    offsetMs: 0,
    analysisVersion: 1,
    change: [0.1, 0.4, 0.8],
    loudnessDelta: [0, 0.5, -0.5],
    summary: {
      changedSeconds: 12,
      changedShare: 0.42,
      loudestChange: { startMs: 1000, endMs: 2000 },
    },
  })
);

mock.module("@/components/jobs/JobsProvider", () => ({
  JobsProvider: ({ children }: { children: unknown }) => children,
  useJobsFinish: () => {},
  useJobsDrain: () => {},
  useJob: () => undefined,
  useJobsLoaded: () => true,
}));
mock.module("@/lib/client-api", () => ({
  clientGetTrackAudioMeasure: getMeasure,
  clientGetTrackAudioDiff: getDiff,
}));

const { MeasureStack } = await import("./MeasureStack");
const { StripRow } = await import("./StripRow");

function createMockStore(): PlayerStore {
  const snapshot = (): PlayerSnapshot =>
    ({
      current: null,
      upcoming: [],
      isPlaying: false,
      duration: 0,
      loadError: null,
      prefs: { volume: 1, muted: false, shuffle: false, repeat: "off" },
      volumeControllable: true,
      compare: null,
      compareProgress: 0,
      analyser: null,
      routed: false,
      lab: { phase: "idle", settings: {}, targetLufs: -14 },
      bounce: null,
    }) as unknown as PlayerSnapshot;

  return {
    subscribe: () => () => {},
    getSnapshot: snapshot,
    getServerSnapshot: snapshot,
    getProgress: () => 0,
    subscribeProgress: () => () => {},
    actions: {} as PlayerActions,
  } as unknown as PlayerStore;
}

function stubViewport(phone: boolean) {
  stubGlobal("innerWidth", phone ? 390 : 1280);
  stubGlobal("matchMedia", () => ({
    matches: phone,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

afterEach(() => {
  cleanup();
  unstubAllGlobals();
  getMeasure.mockClear();
  getDiff.mockClear();
});

const defaultProps = (
  overrides: Partial<ComponentProps<typeof MeasureStack>> = {}
): ComponentProps<typeof MeasureStack> => ({
  trackAudioId: 101,
  previousAudioId: 100,
  previousVersion: 1,
  durationSeconds: 180,
  spectrogramKey: "spec/101.png",
  selectedIds: ["loudness", "spectrogram", "change"],
  onToggle: mock(),
  onClear: mock(),
  getSeconds: () => 0,
  onSeek: mock(),
  live: false,
  ...overrides,
});

function renderStack(
  overrides: Partial<ComponentProps<typeof MeasureStack>> = {}
) {
  const props = defaultProps(overrides);
  const result = render(
    <PoliciesProvider policies={DEFAULT_POLICIES}>
      <PlayerStoreContext value={createMockStore()}>
        <TooltipProvider>
          <MeasureStack {...props} />
        </TooltipProvider>
      </PlayerStoreContext>
    </PoliciesProvider>
  );
  return { ...result, props };
}

describe("MeasureStack", () => {
  it("renders selected strips on desktop and hides unavailable strips like Change on v1", async () => {
    stubViewport(false);
    const { props, unmount } = renderStack({
      trackAudioId: 201,
      previousAudioId: 200,
    });

    await screen.findByRole("slider", { name: /loudness/i });
    await screen.findByRole("slider", { name: /change/i });
    expect(screen.getByRole("slider", { name: /spectrogram/i })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Strips" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Analysis strip" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Spectrogram" }));
    expect(props.onToggle).toHaveBeenCalledWith("spectrogram");

    unmount();
    renderStack({
      trackAudioId: 202,
      previousAudioId: null,
      spectrogramKey: "spec/202.png",
    });

    await screen.findByRole("slider", { name: /loudness/i });
    const legend = screen.getByRole("group", { name: "Strips" });
    expect(
      Array.from(legend.querySelectorAll("button")).map((b) => b.textContent)
    ).toEqual(["Loudness", "Spectrogram"]);
  });

  it("defaults phones to one active strip with lazy diff fetching", async () => {
    stubViewport(true);
    const { props } = renderStack({ trackAudioId: 301, previousAudioId: 300 });

    await screen.findByRole("slider", { name: /loudness/i });

    expect(screen.getAllByRole("slider")).toHaveLength(1);
    expect(screen.queryByRole("slider", { name: /spectrogram/i })).toBeNull();
    expect(screen.queryByRole("slider", { name: /change/i })).toBeNull();
    expect(getDiff).not.toHaveBeenCalled();

    const switcher = screen.getByRole("group", { name: "Analysis strip" });
    expect(
      Array.from(switcher.querySelectorAll("button")).map((b) => b.textContent)
    ).toEqual(["Loudness", "Spectrogram", "Changes"]);

    fireEvent.click(screen.getByRole("button", { name: "Spectrogram" }));
    expect(screen.getByRole("slider", { name: /spectrogram/i })).toBeTruthy();
    expect(screen.queryByRole("slider", { name: /loudness/i })).toBeNull();
    expect(props.onToggle).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Changes" }));
    await screen.findByRole("slider", { name: /change/i });
    expect(screen.getAllByRole("slider")).toHaveLength(1);
    expect(getDiff).toHaveBeenCalledWith(300, 301);
  });

  it("only offers available strips on phone and allows deselecting back to []", async () => {
    stubViewport(true);
    const { unmount } = renderStack({
      trackAudioId: 401,
      previousAudioId: null,
      spectrogramKey: "spec/401.png",
    });

    await screen.findByRole("slider", { name: /loudness/i });
    expect(
      Array.from(
        screen
          .getByRole("group", { name: "Analysis strip" })
          .querySelectorAll("button")
      ).map((b) => b.textContent)
    ).toEqual(["Loudness", "Spectrogram"]);

    unmount();
    const { props } = renderStack({
      trackAudioId: 402,
      previousAudioId: null,
      spectrogramKey: null,
      selectedIds: ["loudness"],
    });

    await screen.findByRole("slider", { name: /loudness/i });
    fireEvent.click(screen.getByRole("button", { name: "Loudness" }));
    expect(props.onClear).toHaveBeenCalledTimes(1);
  });

  it("falls back to an available strip when the active phone strip disappears", async () => {
    stubViewport(true);
    const props = defaultProps({ trackAudioId: 501, previousAudioId: 500 });
    const { rerender } = render(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <PlayerStoreContext value={createMockStore()}>
          <TooltipProvider>
            <MeasureStack {...props} />
          </TooltipProvider>
        </PlayerStoreContext>
      </PoliciesProvider>
    );

    await screen.findByRole("slider", { name: /loudness/i });
    fireEvent.click(screen.getByRole("button", { name: "Changes" }));
    await screen.findByRole("slider", { name: /change/i });

    await act(async () => {
      rerender(
        <PoliciesProvider policies={DEFAULT_POLICIES}>
          <PlayerStoreContext value={createMockStore()}>
            <TooltipProvider>
              <MeasureStack {...props} previousAudioId={null} />
            </TooltipProvider>
          </PlayerStoreContext>
        </PoliciesProvider>
      );
    });

    await screen.findByRole("slider", { name: /loudness/i });
    expect(screen.queryByRole("slider", { name: /change/i })).toBeNull();
  });

  it("hoists Spectrogram Expand into the single-strip bay header and shows an empty hint when no strips are selected", () => {
    stubViewport(false);
    const { unmount } = renderStack({
      trackAudioId: 601,
      selectedIds: ["spectrogram"],
    });

    expect(screen.getByRole("slider", { name: /spectrogram/i })).toBeTruthy();
    // Single-strip spectrogram hoists Expand into the bay header without duplicating a "Spectrogram" sub-heading.
    expect(screen.getAllByText(/^Spectrogram$/i)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    expect(screen.getByRole("button", { name: "Collapse" })).toBeTruthy();

    unmount();
    renderStack({
      trackAudioId: 602,
      selectedIds: [],
    });
    expect(
      screen.getByText(/Select a strip above to inspect loudness/i)
    ).toBeTruthy();
  });

  it("sets initial aria-valuenow and formatted aria-valuetext and updates both on progress frames", () => {
    stubViewport(false);
    const listeners = new Set<(seconds: number) => void>();
    const store = createMockStore();
    store.subscribeProgress = (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };

    const props = defaultProps({
      trackAudioId: 701,
      selectedIds: ["spectrogram"],
      durationSeconds: 180,
      getSeconds: () => 45,
      live: true,
    });

    const { unmount } = render(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <PlayerStoreContext value={store}>
          <TooltipProvider>
            <MeasureStack {...props} />
          </TooltipProvider>
        </PlayerStoreContext>
      </PoliciesProvider>
    );

    const slider = screen.getByRole("slider", { name: /spectrogram/i });
    expect(slider.getAttribute("aria-valuenow")).toBe("0");
    expect(slider.getAttribute("aria-valuetext")).toBe("0:00 of 3:00");

    for (const listener of listeners) listener(75);
    expect(slider.getAttribute("aria-valuenow")).toBe("75");
    expect(slider.getAttribute("aria-valuetext")).toBe("1:15 of 3:00");

    unmount();

    // Standalone StripRow outside MeasureStack (uses StandalonePlayhead + handles duration <= 0).
    const standaloneListeners = new Set<(seconds: number) => void>();
    const standaloneStore = createMockStore();
    standaloneStore.subscribeProgress = (listener) => {
      standaloneListeners.add(listener);
      return () => standaloneListeners.delete(listener);
    };

    const { rerender } = render(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <PlayerStoreContext value={standaloneStore}>
          <StripRow
            label="Compare"
            durationSeconds={120}
            getSeconds={() => 30}
            onSeek={() => {}}
            live
          >
            <div />
          </StripRow>
        </PlayerStoreContext>
      </PoliciesProvider>
    );

    const standaloneSlider = screen.getByRole("slider", { name: /compare/i });
    expect(standaloneSlider.getAttribute("aria-valuenow")).toBe("30");
    expect(standaloneSlider.getAttribute("aria-valuetext")).toBe(
      "0:30 of 2:00"
    );

    for (const listener of standaloneListeners) listener(90);
    expect(standaloneSlider.getAttribute("aria-valuenow")).toBe("90");
    expect(standaloneSlider.getAttribute("aria-valuetext")).toBe(
      "1:30 of 2:00"
    );

    rerender(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <PlayerStoreContext value={standaloneStore}>
          <StripRow
            label="Compare"
            durationSeconds={0}
            getSeconds={() => 30}
            onSeek={() => {}}
            live={false}
          >
            <div />
          </StripRow>
        </PlayerStoreContext>
      </PoliciesProvider>
    );
    expect(standaloneSlider.getAttribute("aria-valuenow")).toBe("0");
    expect(standaloneSlider.getAttribute("aria-valuetext")).toBe("0:00");
  });

  it("renders reserved-height skeleton rows while Loudness and Changes are loading", async () => {
    stubViewport(false);
    let resolveLoudness: (value: number[]) => void = () => {};
    let resolveDiff: (value: TrackAudioDiff) => void = () => {};

    getMeasure.mockImplementation((_id: number, measure: string) =>
      measure === "clipping"
        ? Promise.resolve([])
        : new Promise<number[]>((resolve) => (resolveLoudness = resolve))
    );
    getDiff.mockImplementation(
      () => new Promise<TrackAudioDiff>((resolve) => (resolveDiff = resolve))
    );

    const { container } = renderStack({
      trackAudioId: 801,
      previousAudioId: 800,
      previousVersion: 2,
      selectedIds: ["loudness", "change"],
    });

    const statuses = screen.getAllByRole("status");
    expect(statuses).toHaveLength(2);
    expect(statuses[0]?.getAttribute("aria-busy")).toBe("true");
    expect(statuses[0]?.className).toContain("h-16");
    expect(statuses[1]?.getAttribute("aria-busy")).toBe("true");
    expect(statuses[1]?.className).toContain("h-9");
    expect(screen.getByText("Loading loudness…")).toBeTruthy();
    expect(screen.getByText("Loading changes…")).toBeTruthy();
    expect(screen.getByText("Change · vs v2")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(
      2
    );

    await act(async () => {
      resolveLoudness([-16, -14, -12]);
      resolveDiff({
        fromId: 800,
        toId: 801,
        aligned: true,
        offsetMs: 0,
        analysisVersion: 1,
        change: [0.1, 0.4, 0.8],
        loudnessDelta: [0, 0.5, -0.5],
        summary: {
          changedSeconds: 12,
          changedShare: 0.42,
          loudestChange: { startMs: 1000, endMs: 2000 },
        },
      });
    });

    await screen.findByRole("slider", { name: /loudness/i });
    await screen.findByRole("slider", { name: /change/i });
  });

  it("shows a quiet unavailable notice when server diff is null without offering retry", async () => {
    stubViewport(false);
    getDiff.mockResolvedValueOnce(null as unknown as TrackAudioDiff);

    renderStack({
      trackAudioId: 802,
      previousAudioId: 800,
      previousVersion: 1,
      selectedIds: ["change"],
    });

    await screen.findByText("Comparison unavailable for these versions");
    expect(screen.getByText("Change · vs v1")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(getDiff).toHaveBeenCalledTimes(1);
  });

  it("shows inline error messages with working Retry buttons for Loudness and Changes", async () => {
    stubViewport(false);
    getMeasure.mockImplementation((_id: number, measure: string) =>
      measure === "clipping"
        ? Promise.resolve([])
        : Promise.resolve({
            error: "Loudness read failed",
          } as unknown as number[])
    );
    getDiff.mockResolvedValueOnce({
      error: "Diff read failed",
    } as unknown as TrackAudioDiff);

    renderStack({
      trackAudioId: 803,
      previousAudioId: 800,
      previousVersion: 2,
      selectedIds: ["loudness", "change"],
    });

    await screen.findByText("Loudness read failed");
    await screen.findByText("Diff read failed");
    const retryButtons = screen.getAllByRole("button", { name: "Retry" });
    expect(retryButtons).toHaveLength(2);

    getMeasure.mockImplementation((_id: number, measure: string) =>
      Promise.resolve(measure === "clipping" ? [] : [-15, -13, -11])
    );
    getDiff.mockResolvedValueOnce({
      fromId: 800,
      toId: 803,
      aligned: true,
      offsetMs: 0,
      analysisVersion: 1,
      change: [0.2, 0.6],
      loudnessDelta: [0, 0.2],
      summary: {
        changedSeconds: 8,
        changedShare: 0.3,
        loudestChange: null,
      },
    });

    fireEvent.click(retryButtons[0]!);
    fireEvent.click(retryButtons[1]!);

    await screen.findByRole("slider", { name: /loudness/i });
    await screen.findByRole("slider", { name: /change/i });
  });
});
