import { afterEach, describe, expect, test } from "bun:test";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { DeepDiff } from "@workspace/session-diff";

import type { SetMeta } from "../ipc";
import { argsOf, base, mockApp, teardown } from "../test-support";
import { DeepDiffTracks } from "./deep-diff-tracks";
import { skylineStructure } from "./skyline-model";

afterEach(teardown);

const structure = skylineStructure({
  head: base.headMeta as SetMeta,
  latest: base.latestMeta as SetMeta,
  live: null,
  changed: [],
})!;

const richDiff: DeepDiff = {
  tracks: [
    {
      id: 2,
      name: "Bass",
      kind: "midi",
      status: "changed",
      groupPath: ["Low End"],
      mixer: {
        volumeDb: { from: -6.0, to: -3.5 },
        pan: { from: 0, to: -0.2 },
        panDisplay: { from: "C", to: "10L" },
        muted: { from: false, to: true },
        sends: [{ target: "Reverb", fromDb: null, toDb: -12.0 }],
      },
      routing: {
        output: { from: "Master", to: "Bass Bus" },
      },
      frozen: { from: false, to: true },
      devices: [
        {
          name: "EQ Eight",
          tag: "Eq8",
          status: "added",
          isPlugin: false,
          bypassed: { from: true, to: false },
          params: [{ name: "1 Frequency A", from: "120 Hz", to: "80 Hz" }],
          moreParamsCount: 2,
          blobChanged: false,
          rackChanged: false,
        },
        {
          name: "Serum 2",
          tag: "PluginDevice",
          status: "changed",
          isPlugin: true,
          params: [],
          blobChanged: true,
          rackChanged: true,
        },
      ],
      clips: [
        {
          kind: "midi",
          name: "Sub Line",
          status: "changed",
          barRange: [9, 17],
          locator: "Chorus",
          contentChanged: true,
          midiSummary: {
            noteCountBefore: 4,
            noteCountAfter: 8,
            minKey: 36,
            maxKey: 48,
            minKeyName: "C1",
            maxKeyName: "C2",
            maxPolyphony: 1,
          },
        },
      ],
      automation: [{ target: "Auto Filter Frequency", status: "added" }],
    },
    {
      id: 3,
      name: "Pad",
      kind: "audio",
      status: "added",
      devices: [],
      clips: [
        {
          kind: "audio",
          name: "Pad Stem",
          sampleName: "pad_take2.wav",
          status: "added",
          barRange: [1, 9],
          contentChanged: true,
        },
      ],
      automation: [],
    },
  ],
  sections: [
    {
      tag: "MainTrack",
      displayName: "Main track",
      status: "changed",
      devices: [],
      automation: [],
      details: ["Limiter ceiling -0.3 dB"],
    },
  ],
  samplesReplaced: ["kick.wav"],
  truncated: true,
};

describe("DeepDiffTracks", () => {
  test("lazily fetches get_deep_diff on first expand, renders formatted details, and caches across tracks", async () => {
    const calls = mockApp(base, (command) => {
      if (command === "get_deep_diff") return richDiff;
      return undefined;
    });

    render(
      <DeepDiffTracks
        structure={structure}
        setKey="set-a|main"
        cacheKey="set-a|main|save-1|head-1"
      />
    );

    // Collapsed by default: zero IPC calls on mount.
    expect(argsOf(calls, "get_deep_diff")).toHaveLength(0);

    const bassButton = screen.getByRole("button", { name: /Bass/ });
    expect(bassButton.getAttribute("aria-expanded")).toBe("false");
    const panelId = bassButton.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();

    fireEvent.click(bassButton);
    expect(bassButton.getAttribute("aria-expanded")).toBe("true");

    await waitFor(() => expect(argsOf(calls, "get_deep_diff")).toHaveLength(1));

    const bassPanel = document.getElementById(panelId!);
    expect(bassPanel).toBeTruthy();
    const scoped = within(bassPanel!);
    expect(scoped.getByText("-6.0 dB \u2192 -3.5 dB")).toBeTruthy();
    expect(scoped.getByText("C \u2192 10L")).toBeTruthy();
    expect(scoped.getByText("Muted")).toBeTruthy();
    expect(scoped.getByText("-\u221e dB \u2192 -12.0 dB")).toBeTruthy();
    expect(scoped.getByText("Master \u2192 Bass Bus")).toBeTruthy();
    expect(scoped.getByText("Frozen")).toBeTruthy();
    expect(scoped.getByText("EQ Eight")).toBeTruthy();
    expect(scoped.getByText("120 Hz \u2192 80 Hz")).toBeTruthy();
    expect(scoped.getByText("+2 more params")).toBeTruthy();
    expect(scoped.getByText("Serum 2")).toBeTruthy();
    expect(scoped.getByText("preset changed \u00b7 rack changed")).toBeTruthy();
    expect(
      scoped.getByText(
        "bars 9\u201317 \u00b7 Chorus \u00b7 +4 notes \u00b7 monophonic bassline \u00b7 C1\u2013C2"
      )
    ).toBeTruthy();
    expect(scoped.getByText("Auto Filter Frequency (added)")).toBeTruthy();

    // Section row, replaced sample notice, and truncation notice appear once loaded.
    expect(screen.getByText(/kick\.wav/)).toBeTruthy();
    expect(screen.getByText(/larger diff truncated/i)).toBeTruthy();

    // Expanding a second track reuses the cached DeepDiff without a second IPC call.
    const padButton = screen.getByRole("button", { name: /Pad/ });
    fireEvent.click(padButton);
    expect(padButton.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(/pad_take2\.wav/)).toBeTruthy();
    expect(argsOf(calls, "get_deep_diff")).toHaveLength(1);

    // Expanding the section row shows its details.
    const sectionButton = screen.getByRole("button", { name: /Main track/ });
    fireEvent.click(sectionButton);
    expect(screen.getByText("Limiter ceiling -0.3 dB")).toBeTruthy();
  });

  test("invalidates and refetches when cacheKey changes while expanded, and collapses on setKey change", async () => {
    let version = 1;
    const calls = mockApp(base, (command) => {
      if (command === "get_deep_diff") {
        return {
          ...richDiff,
          tracks: [
            {
              ...richDiff.tracks[0]!,
              mixer: {
                volumeDb: { from: -6.0, to: version === 1 ? -3.5 : -1.0 },
                sends: [],
              },
            },
          ],
          sections: [],
          samplesReplaced: [],
          truncated: false,
        } satisfies DeepDiff;
      }
      return undefined;
    });

    const { rerender } = render(
      <DeepDiffTracks
        structure={structure}
        setKey="set-a|main"
        cacheKey="set-a|main|save-1|head-1"
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Bass/ }));
    expect(await screen.findByText("-6.0 dB \u2192 -3.5 dB")).toBeTruthy();
    expect(argsOf(calls, "get_deep_diff")).toHaveLength(1);

    // A new save arrives while Bass is expanded -> refetches cleanly.
    version = 2;
    rerender(
      <DeepDiffTracks
        structure={structure}
        setKey="set-a|main"
        cacheKey="set-a|main|save-2|head-1"
      />
    );
    expect(await screen.findByText("-6.0 dB \u2192 -1.0 dB")).toBeTruthy();
    expect(argsOf(calls, "get_deep_diff")).toHaveLength(2);

    // Switching to another set collapses open disclosures and stays lazy.
    rerender(
      <DeepDiffTracks
        structure={structure}
        setKey="set-b|main"
        cacheKey="set-b|main|save-9|head-9"
      />
    );
    expect(
      screen.getByRole("button", { name: /Bass/ }).getAttribute("aria-expanded")
    ).toBe("false");
    expect(argsOf(calls, "get_deep_diff")).toHaveLength(2);
  });

  test("surfaces IPC errors with retry and handles null diff cleanly", async () => {
    let shouldFail = true;
    const calls = mockApp(base, (command) => {
      if (command === "get_deep_diff") {
        if (shouldFail) throw "Repo store unreadable.";
        return null;
      }
      return undefined;
    });

    render(
      <DeepDiffTracks
        structure={structure}
        setKey="set-a|main"
        cacheKey="set-a|main|save-1|head-1"
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Bass/ }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Repo store unreadable."
    );

    shouldFail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByText("No deeper track details in the latest save.")
    ).toBeTruthy();
    expect(argsOf(calls, "get_deep_diff")).toHaveLength(2);
    cleanup();
  });

  test("caps visible changed tracks at 5 with an accessible Show all toggle", () => {
    const manyTracks = Array.from({ length: 7 }, (_, index) => ({
      kind: "audio" as const,
      name: `Track ${index + 1}`,
      devices: ["EQ Eight"],
      id: index + 1,
    }));
    const manyStructure = skylineStructure({
      head: { ...(base.headMeta as SetMeta), structure: { tracks: [] } },
      latest: {
        ...(base.latestMeta as SetMeta),
        structure: { tracks: manyTracks },
      },
      live: null,
      changed: [],
    })!;

    mockApp(base);
    render(
      <DeepDiffTracks
        structure={manyStructure}
        setKey="set-a|main"
        cacheKey="set-a|main|save-1|head-1"
      />
    );

    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    const toggle = screen.getByRole("button", {
      name: "Show all 7 changed tracks",
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(screen.getAllByRole("listitem")).toHaveLength(7);
    fireEvent.click(screen.getByRole("button", { name: "Show fewer tracks" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
  });
});
