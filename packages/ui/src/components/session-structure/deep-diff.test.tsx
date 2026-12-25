import type { SaveMeta, SessionTrack } from "@workspace/api/api";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  diffSave,
  diffStructure,
  type DeepDiff,
  type DeepSectionDiff,
  type DeepTrackDiff,
} from "@workspace/session-diff";
import {
  DeepSectionDetails,
  DeepTrackDetails,
  type DeepDiffStatus,
} from "./deep-diff-details";
import { SaveDiffCard } from "./save-diff-card";
import { StructureOutline } from "./structure-outline";

afterEach(cleanup);

const track = (
  name: string,
  over: Partial<SessionTrack> = {}
): SessionTrack => ({
  kind: "audio",
  name,
  devices: [],
  ...over,
});

const meta = (tracks: SessionTrack[]): SaveMeta => ({
  tempo: "124",
  timeSignature: "4/4",
  rootNote: null,
  scale: null,
  tracksCount: null,
  scenesCount: null,
  dawVersion: null,
  samplePaths: null,
  structure: { tracks, clips: { audio: 0, midi: 0 } },
});

const FULL_TRACK_DIFF: DeepTrackDiff = {
  id: 1,
  name: "Kick",
  kind: "audio",
  status: "changed",
  mixer: {
    volumeDb: { from: -6, to: -3.5 },
    pan: { from: 0, to: -0.5 },
    panDisplay: { from: "C", to: "25L" },
    muted: { from: false, to: true },
    sends: [{ target: "A Reverb", fromDb: null, toDb: -12 }],
  },
  routing: {
    input: { from: "Ext. In 1/2", to: "Ext. In 3/4" },
    output: { from: "Master", to: "Drum Bus" },
  },
  frozen: { from: false, to: true },
  devices: [
    {
      name: "EQ Eight",
      tag: "Eq8",
      status: "changed",
      isPlugin: false,
      bypassed: { from: false, to: true },
      params: [
        { name: "Band 1 Freq", from: "80 Hz", to: "120 Hz" },
        { name: "Band 1 Gain", from: "0.0 dB", to: "+2.5 dB" },
      ],
      moreParamsCount: 4,
      blobChanged: false,
      rackChanged: false,
    },
    {
      name: "Pro-Q 3",
      tag: "PluginDevice",
      status: "changed",
      isPlugin: true,
      params: [],
      blobChanged: true,
      rackChanged: false,
    },
    {
      name: "Drum Rack",
      tag: "InstrumentGroupDevice",
      status: "added",
      isPlugin: false,
      params: [],
      blobChanged: false,
      rackChanged: true,
    },
    {
      name: "Utility",
      tag: "StereoGain",
      status: "removed",
      isPlugin: false,
      params: [],
      blobChanged: false,
      rackChanged: false,
    },
  ],
  clips: [
    {
      kind: "audio",
      name: "Kick Loop",
      status: "changed",
      sampleName: "Samples/Imported/Kick_909.wav",
      barRange: [9, 17],
      locator: "Chorus",
      disabled: { from: false, to: true },
      contentChanged: true,
    },
    {
      kind: "midi",
      name: "Pad Chords",
      status: "changed",
      barRange: [1, 9],
      locator: "Intro",
      contentChanged: true,
      midiSummary: {
        noteCountBefore: 8,
        noteCountAfter: 12,
        minKey: 48,
        maxKey: 79,
        minKeyName: "C2",
        maxKeyName: "G4",
        maxPolyphony: 4,
      },
    },
  ],
  automation: [
    { target: "Volume", status: "added" },
    { target: "Auto Filter Frequency", status: "changed" },
    { target: "Pan", status: "removed" },
  ],
};

const FULL_DEEP_DIFF: DeepDiff = {
  tracks: [FULL_TRACK_DIFF],
  sections: [
    {
      tag: "MasterTrack",
      displayName: "Master track",
      status: "changed",
      mixer: {
        volumeDb: { from: 0, to: -0.5 },
        sends: [],
      },
      devices: [
        {
          name: "Limiter",
          tag: "Limiter",
          status: "changed",
          isPlugin: false,
          params: [{ name: "Ceiling", from: "-0.3 dB", to: "-1.0 dB" }],
          blobChanged: false,
          rackChanged: false,
        },
      ],
      automation: [{ target: "Song Tempo", status: "changed" }],
      details: [],
    },
    {
      tag: "Locators",
      status: "changed",
      devices: [],
      automation: [],
      details: ["Added locator Chorus at bar 9"],
    },
    {
      tag: "Scenes",
      status: "changed",
      devices: [],
      automation: [],
      details: ["Renamed Scene 2 → Drop"],
    },
  ],
  samplesReplaced: ["Samples/Processed/Snare_Top.wav"],
  truncated: true,
};

describe("DeepTrackDetails", () => {
  it("renders mixer & routing, devices, clips, and automation with musical formatters", () => {
    const { container } = render(<DeepTrackDetails track={FULL_TRACK_DIFF} />);

    // Mixer & Routing
    expect(screen.getByText("Mixer & Routing")).toBeTruthy();
    expect(screen.getByText("-6.0 dB")).toBeTruthy();
    expect(screen.getByText("-3.5 dB")).toBeTruthy();
    expect(screen.getByText("C")).toBeTruthy();
    expect(screen.getByText("25L")).toBeTruthy();
    expect(screen.getByText("Muted")).toBeTruthy();
    expect(screen.getByText("Send · A Reverb")).toBeTruthy();
    expect(screen.getByText("-∞ dB")).toBeTruthy();
    expect(screen.getByText("-12.0 dB")).toBeTruthy();
    expect(screen.getByText("Ext. In 1/2")).toBeTruthy();
    expect(screen.getByText("Ext. In 3/4")).toBeTruthy();
    expect(screen.getByText("Drum Bus")).toBeTruthy();
    expect(screen.getByText("Frozen")).toBeTruthy();

    // Devices
    expect(screen.getByText("Devices")).toBeTruthy();
    expect(screen.getByText("EQ Eight")).toBeTruthy();
    expect(screen.getByText("Bypassed")).toBeTruthy();
    expect(screen.getByText("Band 1 Freq")).toBeTruthy();
    expect(screen.getByText("80 Hz")).toBeTruthy();
    expect(screen.getByText("120 Hz")).toBeTruthy();
    expect(screen.getByText("+4 more")).toBeTruthy();
    expect(screen.getByText("Pro-Q 3")).toBeTruthy();
    expect(screen.getByText("Preset / state changed")).toBeTruthy();
    expect(screen.getByText("Drum Rack")).toBeTruthy();
    expect(screen.getByText("Rack chain edited")).toBeTruthy();
    expect(screen.getByText("Utility")).toBeTruthy();

    // Clips
    expect(screen.getByText("Clips")).toBeTruthy();
    expect(screen.getByText("Kick Loop")).toBeTruthy();
    const sampleEl = screen.getByText("Kick_909.wav");
    expect(sampleEl.getAttribute("title")).toBe(
      "Samples/Imported/Kick_909.wav"
    );
    expect(screen.getByText("bars 9–17 · Chorus")).toBeTruthy();
    expect(screen.getByText("Disabled")).toBeTruthy();
    expect(screen.getByText("Pad Chords")).toBeTruthy();
    expect(screen.getByText("+4 notes · chords · C2–G4")).toBeTruthy();

    // Automation
    expect(screen.getByText("Automation")).toBeTruthy();
    expect(screen.getByText("Volume (added)")).toBeTruthy();
    expect(screen.getByText("Auto Filter Frequency (edited)")).toBeTruthy();
    expect(screen.getByText("Pan (removed)")).toBeTruthy();

    // Decorative icons are hidden from assistive technology
    for (const svg of container.querySelectorAll("svg")) {
      expect(svg.getAttribute("aria-hidden")).toBe("true");
    }
  });

  it("returns null when a track has no deep detail sections", () => {
    const empty: DeepTrackDiff = {
      id: 9,
      name: "Empty",
      kind: "audio",
      status: "changed",
      devices: [],
      clips: [],
      automation: [],
    };
    const { container } = render(<DeepTrackDetails track={empty} />);
    expect(container.innerHTML).toBe("");
  });
});

describe("DeepSectionDetails", () => {
  it("renders MasterTrack, MainTrack, Locators, and Scenes sections cleanly", () => {
    const mainTrack: DeepSectionDiff = {
      tag: "MainTrack",
      displayName: "Main track",
      status: "changed",
      mixer: { volumeDb: { from: -1, to: 0 }, sends: [] },
      devices: [],
      automation: [],
      details: [],
    };

    render(
      <div>
        <DeepSectionDetails section={FULL_DEEP_DIFF.sections[0]!} />
        <DeepSectionDetails section={mainTrack} />
        <DeepSectionDetails section={FULL_DEEP_DIFF.sections[1]!} />
        <DeepSectionDetails section={FULL_DEEP_DIFF.sections[2]!} />
      </div>
    );

    expect(screen.getByText("Master track")).toBeTruthy();
    expect(screen.getByText("Main track")).toBeTruthy();
    expect(screen.getByText("Limiter")).toBeTruthy();
    expect(screen.getByText("Song Tempo (edited)")).toBeTruthy();
    expect(screen.getByText("Locators")).toBeTruthy();
    expect(screen.getByText("Added locator Chorus at bar 9")).toBeTruthy();
    expect(screen.getByText("Scenes")).toBeTruthy();
    expect(screen.getByText("Renamed Scene 2 → Drop")).toBeTruthy();
  });
});

describe("StructureOutline deep-diff integration", () => {
  const before = meta([
    track("Kick", { id: 1, devices: ["EQ Eight"] }),
    track("Pad", { id: 2, kind: "midi", devices: ["Wavetable"] }),
  ]);
  const after = meta([
    track("Kick", { id: 1, devices: ["EQ Eight", "Drum Rack"] }),
    track("Pad", { id: 2, kind: "midi", devices: ["Wavetable"] }),
  ]);
  const structureDiff = diffStructure(before, after);

  it("renders no disclosure controls when deep-diff props are omitted", () => {
    render(<StructureOutline diff={structureDiff} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("supports lazy fetching on expand (idle -> loading -> ok) with accessible ARIA wiring", () => {
    const onRequest = mock(() => {});

    const { rerender } = render(
      <StructureOutline
        diff={structureDiff}
        deepDiff={null}
        deepDiffStatus="idle"
        onRequestDeepDiff={onRequest}
      />
    );

    const kickBtn = screen.getByRole("button", { name: /Kick/i });
    expect(kickBtn.getAttribute("aria-expanded")).toBe("false");
    const panelId = kickBtn.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    const panel = document.getElementById(panelId!);
    expect(panel).toBeTruthy();
    expect(panel?.getAttribute("role")).toBe("region");
    expect(panel?.className).toContain("hidden");

    // Expanding while idle triggers onRequestDeepDiff once
    fireEvent.click(kickBtn);
    expect(onRequest).toHaveBeenCalledTimes(1);
    expect(kickBtn.getAttribute("aria-expanded")).toBe("true");
    expect(panel?.className).not.toContain("hidden");

    // Loading state shows polite status copy
    rerender(
      <StructureOutline
        diff={structureDiff}
        deepDiff={null}
        deepDiffStatus="loading"
        onRequestDeepDiff={onRequest}
      />
    );
    expect(screen.getByRole("status").textContent).toContain(
      "Loading track details"
    );

    // Loaded state renders summary chips, DeepTrackDetails, sections, replaced samples, and truncation notice
    rerender(
      <StructureOutline
        diff={structureDiff}
        deepDiff={FULL_DEEP_DIFF}
        deepDiffStatus="ok"
        onRequestDeepDiff={onRequest}
      />
    );

    // Summary badges on Kick disclosure button
    expect(kickBtn.textContent).toContain("mixer");
    expect(kickBtn.textContent).toContain("4 devices");
    expect(kickBtn.textContent).toContain("2 clips");
    expect(kickBtn.textContent).toContain("3 automation lanes");

    // Expanded panel renders DeepTrackDetails
    expect(screen.getByText("Mixer & Routing")).toBeTruthy();
    expect(screen.getByText("Preset / state changed")).toBeTruthy();
    expect(screen.getByText("Rack chain edited")).toBeTruthy();

    // Unchanged Pad track has no disclosure button once loaded
    expect(screen.queryByRole("button", { name: /Pad/i })).toBeNull();

    // Non-track footer: sections, replaced samples, truncation notice
    expect(screen.getByText("Set sections")).toBeTruthy();
    expect(screen.getByText("Master track")).toBeTruthy();
    expect(screen.getByText("Samples replaced")).toBeTruthy();
    const replaced = screen.getByText("Snare_Top.wav");
    expect(replaced.getAttribute("title")).toBe(
      "Samples/Processed/Snare_Top.wav"
    );
    expect(
      screen.getByText(
        "Deep diff truncated — some lower-priority changes were omitted."
      )
    ).toBeTruthy();

    // Collapsing hides the panel without re-fetching
    fireEvent.click(kickBtn);
    expect(kickBtn.getAttribute("aria-expanded")).toBe("false");
    expect(onRequest).toHaveBeenCalledTimes(1);
  });

  it("keeps an already-opened unchanged track legible after load completes until collapsed", () => {
    const onRequest = mock(() => {});
    const { rerender } = render(
      <StructureOutline
        diff={structureDiff}
        deepDiff={null}
        deepDiffStatus="idle"
        onRequestDeepDiff={onRequest}
      />
    );

    const padBtn = screen.getByRole("button", { name: /Pad/i });
    fireEvent.click(padBtn);
    expect(onRequest).toHaveBeenCalledTimes(1);

    rerender(
      <StructureOutline
        diff={structureDiff}
        deepDiff={FULL_DEEP_DIFF}
        deepDiffStatus="ok"
        onRequestDeepDiff={onRequest}
      />
    );

    expect(
      screen.getByText(
        "No mixer, device, clip, or automation changes recorded on this track."
      )
    ).toBeTruthy();

    fireEvent.click(padBtn);
    expect(screen.queryByRole("button", { name: /Pad/i })).toBeNull();
  });

  it("renders cleanly with renderToStaticMarkup for SSR and static surfaces", () => {
    const html = renderToStaticMarkup(
      <StructureOutline
        diff={structureDiff}
        deepDiff={FULL_DEEP_DIFF}
        deepDiffStatus="ok"
      />
    );
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Master track");
    expect(html).toContain("Snare_Top.wav");
  });

  it("renders clean fallback copy for pruned, unavailable, and error states with retry on error", () => {
    const cases: {
      status: Exclude<DeepDiffStatus, "idle" | "loading" | "ok">;
      reason?: string;
      expected: string;
      role: "status" | "alert";
    }[] = [
      {
        status: "pruned",
        reason: "Older save objects were pruned by retention policy.",
        expected: "Older save objects were pruned by retention policy.",
        role: "status",
      },
      {
        status: "unavailable",
        expected: "Deep details are not available for this comparison.",
        role: "status",
      },
      {
        status: "error",
        reason: "Network timeout while fetching diff.",
        expected: "Network timeout while fetching diff.",
        role: "alert",
      },
    ];

    for (const testCase of cases) {
      const retry = mock(() => {});
      render(
        <StructureOutline
          diff={structureDiff}
          deepDiff={null}
          deepDiffStatus={testCase.status}
          deepDiffReason={testCase.reason ?? null}
          onRequestDeepDiff={retry}
        />
      );

      const trigger = screen.getByRole("button", { name: /Kick/i });
      fireEvent.click(trigger);

      const notice = screen.getByRole(testCase.role);
      expect(notice.textContent).toContain(testCase.expected);

      if (testCase.status === "error") {
        const retryButton = screen.getByRole("button", { name: "Try again" });
        fireEvent.click(retryButton);
        expect(retry).toHaveBeenCalledTimes(1);
      } else {
        expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
      }

      cleanup();
    }
  });

  it("keeps group bus disclosures outside <summary> and opens groups containing deep-only track changes", () => {
    const drums: SessionTrack[] = [
      track("DRUMS", { kind: "group", id: 100 }),
      ...Array.from({ length: 10 }, (_, i) =>
        track(`Hit ${i}`, { id: 200 + i, groupId: 100 })
      ),
    ];
    const unchangedShallow = diffStructure(meta(drums), meta(drums));
    const deep: DeepDiff = {
      tracks: [
        {
          id: 100,
          name: "DRUMS",
          kind: "group",
          status: "changed",
          mixer: { volumeDb: { from: 0, to: -2 }, sends: [] },
          devices: [],
          clips: [],
          automation: [],
        },
        {
          id: 203,
          name: "Hit 3",
          kind: "audio",
          status: "changed",
          mixer: {
            pan: { from: 0, to: 0.4 },
            panDisplay: { from: "C", to: "20R" },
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

    const { container } = render(
      <StructureOutline
        diff={unchangedShallow}
        deepDiff={deep}
        deepDiffStatus="ok"
      />
    );

    // Group opens automatically despite exceeding 8 tracks because deep changes exist inside
    const details = container.querySelector("details")!;
    expect(details.open).toBe(true);
    expect(details.hasAttribute("data-unchanged")).toBe(false);

    // WCAG: no interactive <button> nested inside <summary>
    const summary = details.querySelector("summary")!;
    expect(summary.querySelector("button")).toBeNull();

    // Group bus disclosure works cleanly
    const groupBtn = screen.getByRole("button", { name: /DRUMS group/i });
    fireEvent.click(groupBtn);
    expect(screen.getByText("-2.0 dB")).toBeTruthy();

    // Child track with deep-only change is expandable and not marked unchanged
    const hitBtn = screen.getByRole("button", { name: /Hit 3/i });
    fireEvent.click(hitBtn);
    expect(screen.getByText("20R")).toBeTruthy();
  });
});

describe("SaveDiffCard deep-diff forwarding", () => {
  it("forwards deep-diff props to StructureOutline and hides the empty notice when deep changes exist", () => {
    const sameMeta = meta([track("Kick", { id: 1, devices: ["EQ Eight"] })]);
    const diff = diffSave(sameMeta, sameMeta, ["structure"]);

    render(
      <SaveDiffCard
        diff={diff}
        saves={{
          before: { at: "2026-06-14T18:32:00Z" },
          after: { at: "2026-06-14T21:05:00Z" },
        }}
        asOf={new Date("2026-06-20T12:00:00Z")}
        timeZone="UTC"
        deepDiff={FULL_DEEP_DIFF}
        deepDiffStatus="ok"
      />
    );

    expect(
      screen.queryByText(
        "No track, device, clip or setting changes between these saves."
      )
    ).toBeNull();
    const kickBtn = screen.getByRole("button", {
      name: /Kick/i,
      expanded: false,
    });
    fireEvent.click(kickBtn);
    expect(screen.getByText("Mixer & Routing")).toBeTruthy();
    expect(screen.getByText("Set sections")).toBeTruthy();
  });
});
