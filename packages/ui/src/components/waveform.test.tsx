import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { MotionProvider } from "./motion-provider";
import { clusterMarks, playedBars, WaveMarks, Waveform } from "./waveform";

afterEach(cleanup);

const PEAKS = [0.1, 0.4, 0.8, 0.2];

describe("Waveform & WaveMarks", () => {
  it("renders accessible comment pins (open vs resolved, omitted without duration) and playhead progress", () => {
    const html = renderToStaticMarkup(
      <Waveform
        peaks={PEAKS}
        comparePeaks={[0.5, 0.5]}
        count={4}
        progress={0.5}
        duration={120}
        marks={[
          { id: 1, positionMs: 30_000, author: "Sam", excerpt: "Hi" },
          { id: 2, positionMs: 42_000, resolved: true },
        ]}
        label="Waveform of Signal"
      />
    );
    expect(html).toContain('role="img" aria-label="Waveform of Signal"');
    expect(html).toContain('style="--played:2"');
    expect(html).toContain('aria-label="Comment by Sam at 0:30"');
    expect(html).toContain('aria-label="Resolved comment at 0:42"');

    const noDuration = renderToStaticMarkup(
      <Waveform
        peaks={PEAKS}
        count={4}
        marks={[{ id: 1, positionMs: 30_000 }]}
        label="Wave"
      />
    );
    expect(noDuration).not.toContain("Comment at");
    expect(noDuration).not.toContain("--played");
  });

  it("seeks on resolved pin click, shows open vs resolved note details on focus, and dismisses on Escape", async () => {
    const onMarkerClick = mock();
    render(
      <WaveMarks
        marks={[
          {
            id: 7,
            positionMs: 30_000,
            author: "Sam",
            excerpt: "Kick is loud",
            resolved: true,
            resolvedBy: "Alex",
          },
          { id: 8, positionMs: 90_000, excerpt: "Snare dry" },
        ]}
        duration={120}
        onMarkerClick={onMarkerClick}
      />,
      { wrapper: MotionProvider }
    );

    const [resolvedPin, openPin] = screen.getAllByRole("button");
    fireEvent.click(resolvedPin!);
    expect(onMarkerClick).toHaveBeenCalledWith([7]);

    fireEvent.focus(resolvedPin!);
    expect(screen.getByText("Resolved · Alex")).toBeTruthy();

    fireEvent.keyDown(resolvedPin!, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByText("Resolved · Alex")).toBeNull()
    );

    fireEvent.focus(openPin!);
    expect(screen.getByText("Snare dry")).toBeTruthy();
    expect(screen.queryByText(/Resolved/)).toBeNull();
  });

  it("clusters adjacent pins within ~2.5% duration into a count badge that passes all IDs on click", () => {
    const clustered = clusterMarks(
      [
        { id: 1, positionMs: 30_000 },
        { id: 2, positionMs: 31_000 },
        { id: 3, positionMs: 90_000 },
      ],
      100
    );
    expect(clustered.map((c) => c.ids)).toEqual([[1, 2], [3]]);

    const onMarkerClick = mock();
    render(
      <WaveMarks
        marks={[
          { id: 1, positionMs: 30_000, author: "Sam", excerpt: "First" },
          { id: 2, positionMs: 31_000, author: "Alex", excerpt: "Second" },
          { id: 3, positionMs: 90_000, author: "Jo", excerpt: "Far away" },
        ]}
        duration={100}
        onMarkerClick={onMarkerClick}
      />
    );

    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(2);
    expect(buttons[0]!.textContent).toBe("2");
    fireEvent.click(buttons[0]!);
    expect(onMarkerClick).toHaveBeenCalledWith([1, 2]);
  });

  it("playedBars rounds progress to the nearest bar count", () => {
    expect([
      playedBars(0, 160),
      playedBars(0.5, 160),
      playedBars(0.004, 160),
      playedBars(1, 96),
    ]).toEqual(["0", "80", "1", "96"]);
  });
});
