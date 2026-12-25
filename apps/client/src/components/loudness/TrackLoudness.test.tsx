import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import type {
  CollectionLoudness as CollectionLoudnessSummary,
  TrackAudioWithAsset,
} from "@workspace/api/api";

mock.module("@/components/loudness/LiveLoudnessScale", () => ({
  LiveLoudnessScale: ({
    label,
    marks,
  }: {
    label: string;
    marks: { lufs: number; label: string }[];
  }) => (
    <div
      data-testid="live-loudness-scale"
      aria-label={label}
      data-marks={marks.length}
    />
  ),
}));

mock.module("@/actions/track-audios", () => ({ analyseTrackAudio: mock() }));

let mockTrackAudio: {
  audios: TrackAudioWithAsset[];
  selected: TrackAudioWithAsset | null;
} = { audios: [], selected: null };

mock.module("@/components/track-audio/TrackAudioContext", () => ({
  useTrackAudio: () => mockTrackAudio,
}));

const { TrackLoudness } = await import("./TrackLoudness");
const { CollectionLoudness } = await import("./CollectionLoudness");
const { LabCaption } = await import("./LabCaption");

const format = defaultFormatters();

afterEach(() => {
  cleanup();
});

describe("loudness components", () => {
  it("TrackLoudness renders measuring state when unmeasured and LUFS/TP readings when measured", () => {
    const unmeasured = {
      id: 1,
      version: 1,
      lufs: null,
      truePeakDb: null,
      analysisOutstanding: true,
      asset: { name: "v1.wav" },
    } as unknown as TrackAudioWithAsset;
    mockTrackAudio = { audios: [unmeasured], selected: unmeasured };

    const view = render(<TrackLoudness trackId={10} />);
    expect(screen.getByText("measuring…")).toBeTruthy();

    const measured = {
      id: 2,
      version: 2,
      lufs: -11.4,
      truePeakDb: -0.8,
      asset: { name: "v2.wav" },
    } as unknown as TrackAudioWithAsset;
    mockTrackAudio = { audios: [unmeasured, measured], selected: measured };
    view.rerender(<TrackLoudness trackId={10} />);

    expect(screen.getByText("2 versions")).toBeTruthy();
    expect(screen.getByText("LUFS")).toBeTruthy();
    expect(screen.getByText("TP")).toBeTruthy();
    expect(
      screen.getByTestId("live-loudness-scale").getAttribute("data-marks")
    ).toBe("1");
  });

  it("CollectionLoudness renders median, range, and track marks", () => {
    const summary: NonNullable<CollectionLoudnessSummary> = {
      measured: 2,
      total: 3,
      median: -12.5,
      min: -14.2,
      max: -10.8,
      tracks: [
        { trackId: 1, title: "Intro", lufs: -14.2 },
        { trackId: 2, title: "Peak", lufs: -10.8 },
      ],
    } as unknown as NonNullable<CollectionLoudnessSummary>;

    render(
      <CollectionLoudness collectionId={4} loudness={summary} format={format} />
    );

    expect(screen.getByText(/median/i)).toBeTruthy();
    expect(
      screen.getByTestId("live-loudness-scale").getAttribute("data-marks")
    ).toBe("2");
  });

  it("LabCaption shows 'after the Lab' only when afterLab is true", () => {
    const view = render(<LabCaption caption="MOMENTARY" afterLab={false} />);
    expect(screen.getByText("MOMENTARY")).toBeTruthy();
    expect(screen.queryByText("after the Lab")).toBeNull();

    view.rerender(<LabCaption caption="MOMENTARY" afterLab />);
    expect(screen.getByText("after the Lab")).toBeTruthy();
  });
});
