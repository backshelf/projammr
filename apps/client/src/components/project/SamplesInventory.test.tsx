import { beforeEach, describe, expect, mock, test } from "bun:test";
import { render } from "@testing-library/react";
import type { SampleUsage, SessionSummary } from "@workspace/api/api";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";

const cachedProjectSamples = mock();
const cachedSessionSummaries = mock();

mock.module("@/lib/server-data", () => ({
  cachedProjectSamples,
  cachedSessionSummaries,
}));
let policies = DEFAULT_POLICIES;
mock.module("@/lib/policies/server", () => ({
  cachedPolicies: async () => policies,
}));

const { SamplesInventory } = await import("./SamplesInventory");

const session = (id: number, name: string): SessionSummary => ({
  id,
  name,
  daw: "ableton",
  dawName: null,
  trackId: null,
  trackTitle: null,
  main: false,
  updatedAt: "2026-09-01T00:00:00.000Z",
  archived: false,
});

const usage = (
  path: string,
  sessionIds: number[],
  extra: Partial<SampleUsage> = {}
): SampleUsage => ({
  path,
  kind: "project",
  sessions: sessionIds.length,
  sessionIds,
  missing: false,
  ...extra,
});

const SESSIONS = [session(1, "Invented Set A"), session(2, "Invented Set B")];
const USAGE = [
  usage("/Users/demo/Samples/Shared Kick.wav", [1, 2]),
  usage("/Users/demo/Samples/Lost Hat.wav", [1, 2], { missing: true }),
  usage("/Library/Core/Drums/Core Clap.wav", [1, 2], { kind: "library" }),
];

const renderSection = async (library: boolean) =>
  render(await SamplesInventory({ projectId: 7, library }));

const link = (container: HTMLElement, text: string) =>
  [...container.querySelectorAll("a")].find((a) => a.textContent === text);

beforeEach(() => {
  cachedProjectSamples.mockReset();
  cachedSessionSummaries.mockReset();
  cachedProjectSamples.mockResolvedValue(USAGE);
  cachedSessionSummaries.mockResolvedValue(SESSIONS);
  policies = DEFAULT_POLICIES;
});

describe("SamplesInventory", () => {
  test("links the Library toggle and All samples page with the current Library state", async () => {
    const off = await renderSection(false);
    const pill = link(off.container, "Show library samples");
    expect(pill?.getAttribute("href")).toBe("/project/7?library=1");
    expect(pill?.hasAttribute("data-pressed")).toBe(false);
    expect(link(off.container, "All samples")?.getAttribute("href")).toBe(
      "/project/7/samples"
    );
    off.unmount();

    const on = await renderSection(true);
    const pressed = link(on.container, "Hide library samples");
    expect(pressed?.getAttribute("href")).toBe("/project/7");
    expect(pressed?.hasAttribute("data-pressed")).toBe(true);
    expect(link(on.container, "All samples")?.getAttribute("href")).toBe(
      "/project/7/samples?library=1"
    );
  });

  test("writes both links against a viewer whose Library is on by default", async () => {
    const samples = DEFAULT_POLICIES.shell.inventoryDefaults.samples;
    policies = {
      ...DEFAULT_POLICIES,
      shell: {
        ...DEFAULT_POLICIES.shell,
        inventoryDefaults: {
          ...DEFAULT_POLICIES.shell.inventoryDefaults,
          samples: { ...samples, library: true },
        },
      },
    };

    const on = await renderSection(true);
    expect(
      link(on.container, "Hide library samples")?.getAttribute("href")
    ).toBe("/project/7?library=0");
    expect(link(on.container, "All samples")?.getAttribute("href")).toBe(
      "/project/7/samples"
    );
    on.unmount();

    const off = await renderSection(false);
    expect(
      link(off.container, "Show library samples")?.getAttribute("href")
    ).toBe("/project/7");
    expect(link(off.container, "All samples")?.getAttribute("href")).toBe(
      "/project/7/samples?library=0"
    );
  });

  test("still shows the section when only library samples exist and the toggle is off", async () => {
    cachedProjectSamples.mockResolvedValue([USAGE[2]]);

    const { container } = await renderSection(false);

    expect(container.textContent).toContain("0 samples across 0 sets");
  });

  test("renders nothing when the project has no samples or either read fails", async () => {
    cachedProjectSamples.mockResolvedValue([]);
    expect(await SamplesInventory({ projectId: 7, library: false })).toBeNull();

    cachedProjectSamples.mockResolvedValue({ error: "boom" });
    expect(await SamplesInventory({ projectId: 7, library: false })).toBeNull();

    cachedProjectSamples.mockResolvedValue(USAGE);
    cachedSessionSummaries.mockResolvedValue({ error: "boom" });
    expect(await SamplesInventory({ projectId: 7, library: false })).toBeNull();
  });
});
