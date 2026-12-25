import type { SaveMeta, SessionTrack } from "@workspace/api/api";
import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_FORMAT_PREFS,
  defaultFormatters,
  formattersFor,
} from "@workspace/ui/lib/formatters";
import { diffSave } from "@workspace/session-diff";
import { SaveDiffCard, savePairLabel } from "./save-diff-card";

const ZONE = "Etc/GMT-10";
const asOf = new Date("2026-06-20T12:00:00+10:00");
const format = defaultFormatters(ZONE);

const track = (name: string, devices: string[] = []): SessionTrack => ({
  kind: "audio",
  name,
  devices,
});

const meta = (over: Partial<SaveMeta> = {}): SaveMeta => ({
  tempo: "124",
  timeSignature: "4/4",
  rootNote: "F",
  scale: "Minor",
  tracksCount: null,
  scenesCount: null,
  dawVersion: null,
  samplePaths: null,
  structure: {
    tracks: [track("Kick", ["EQ Eight"]), track("Pad")],
    clips: { audio: 4, midi: 2 },
  },
  ...over,
});

const ABLETON = ["tempo", "structure", "clips", "samplePaths", "trackColors"];

describe("savePairLabel", () => {
  const stamp = (at: string) => ({ at });

  it("formats same-day, cross-day, first-save, and 12-hour clock labels", () => {
    expect(
      savePairLabel(
        {
          before: stamp("2026-06-14T18:32:00+10:00"),
          after: stamp("2026-06-14T21:05:00+10:00"),
        },
        { asOf, format }
      )
    ).toBe("Sun 14 Jun · 18:32 → 21:05");

    expect(
      savePairLabel(
        {
          before: stamp("2026-06-13T22:10:00+10:00"),
          after: stamp("2026-06-14T21:05:00+10:00"),
        },
        { asOf, format }
      )
    ).toBe("Sat 13 Jun 22:10 → Sun 14 Jun 21:05");

    expect(
      savePairLabel(
        { before: null, after: stamp("2026-06-20T09:15:00+10:00") },
        { asOf, format }
      )
    ).toBe("Today · 09:15 · first save seen");

    const twelve = formattersFor(
      { ...DEFAULT_FORMAT_PREFS, clock: "12h" },
      ZONE
    );
    expect(
      savePairLabel(
        { before: null, after: stamp("2026-06-20T21:15:00+10:00") },
        { asOf, format: twelve }
      )
    ).toBe("Today · 9:15 pm · first save seen");
  });
});

const UNCHANGED =
  "No track, device, clip or setting changes between these saves.";

describe("SaveDiffCard", () => {
  const saves = {
    before: { at: "2026-06-14T18:32:00+10:00", machine: "Studio iMac" },
    after: { at: "2026-06-14T21:05:00+10:00", machine: "Studio iMac" },
  };

  const render = (
    diff: ReturnType<typeof diffSave>,
    extra: Partial<Parameters<typeof SaveDiffCard>[0]> = {}
  ) =>
    renderToStaticMarkup(
      <SaveDiffCard
        diff={diff}
        saves={saves}
        asOf={asOf}
        timeZone={ZONE}
        {...extra}
      />
    );

  it("renders changed diffs, unchanged notice, first-save state, and DAW capability masking", () => {
    const changed = render(
      diffSave(
        meta(),
        meta({
          tempo: "128",
          structure: {
            tracks: [track("Kick", ["EQ Eight", "Saturator"]), track("Pad")],
            clips: { audio: 6, midi: 2 },
          },
        }),
        ABLETON
      ),
      { daw: "Ableton Live 12.3" }
    );
    expect(changed).toContain('role="group"');
    expect(changed).toContain('<button type="button"');
    expect(changed).toContain('aria-label="Kick, changed"');
    expect(changed).toContain('aria-live="polite"');
    expect(changed).toContain("ruler-caret");
    expect(changed).toContain("2 tracks · 1 changed");
    expect(changed).toContain("+Saturator");
    expect(changed).toContain("Ableton Live 12.3 · Studio iMac");

    const staticCard = render(
      diffSave(
        meta(),
        meta({
          tempo: "128",
          structure: {
            tracks: [track("Kick", ["EQ Eight", "Saturator"]), track("Pad")],
            clips: { audio: 6, midi: 2 },
          },
        }),
        ABLETON
      ),
      { skylineReadout: false }
    );
    expect(staticCard).toContain('role="img"');
    expect(staticCard).not.toContain('<button type="button"');
    expect(staticCard).not.toContain("tabindex=");

    expect(render(diffSave(meta(), meta(), ABLETON))).toContain(UNCHANGED);
    // A card about the set as it is leaves out a change block with nothing in it.
    const quiet = render(diffSave(meta(), meta(), ABLETON), {
      changesHeading: "Since the previous save",
    });
    expect(quiet).not.toContain(UNCHANGED);
    expect(quiet).not.toContain("Since the previous save");
    expect(
      render(diffSave(meta(), meta({ tempo: "128" }), ABLETON), {
        changesHeading: "Since the previous save",
      })
    ).toContain("Since the previous save");

    const first = render(diffSave(null, meta(), ABLETON), {
      saves: { before: null, after: saves.after },
    });
    expect(first).toContain("first save seen");
    expect(first).not.toContain("data-mark=");
    expect(first).not.toContain(UNCHANGED);

    const tempoOnly = render(
      diffSave(meta(), meta({ tempo: "130" }), ["tempo"])
    );
    expect(tempoOnly).not.toContain("data-diff-row");
    expect(tempoOnly).toContain("ruler-caret");
  });

  it("supports figure caption, custom when slot, and header actions", () => {
    const figure = renderToStaticMarkup(
      <SaveDiffCard
        as="figure"
        diff={diffSave(meta(), meta(), ABLETON)}
        saves={saves}
        asOf={asOf}
        timeZone={ZONE}
        when={<span>Custom range</span>}
        actions={<button type="button">Changes</button>}
      >
        <figcaption>halogen long outro.als</figcaption>
      </SaveDiffCard>
    );
    expect(figure).toMatch(/^<figure[^>]*><figcaption>halogen long outro.als/);
    expect(figure).toContain("<span>Custom range</span>");
    expect(figure).not.toContain("18:32 → 21:05");
    expect(figure).toMatch(
      /<header.*<button type="button">Changes<\/button>.*<\/header>/
    );
  });
});
