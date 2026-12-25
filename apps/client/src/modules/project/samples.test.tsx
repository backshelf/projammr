import { beforeEach, describe, expect, mock, test } from "bun:test";
import { cleanup, render } from "@testing-library/react";
import type {
  SampleSession,
  SampleUsage,
  SessionSummary,
  TrackSummary,
} from "@workspace/api/api";
import type { ComponentProps, ReactElement } from "react";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";

mock.module("server-only", () => ({}));
mock.module("@/lib/inventory-map", () => ({
  inventoryMapOpen: async () => false,
}));

let policies = DEFAULT_POLICIES;
mock.module("@/lib/policies/server", () => ({
  cachedPolicies: async () => policies,
}));

const getProjectSamples = mock();
const getSampleSessions = mock();
mock.module("@/actions/projects", () => ({
  getProjectPlugins: mock(),
  getProjectSamples,
  getSampleSessions,
}));

const cachedProject = mock();
const cachedSessionSummaries = mock();
const cachedTrackSummaries = mock();
mock.module("@/lib/server-data", () => ({
  cachedProject,
  cachedSessionSummaries,
  cachedTrackSummaries,
}));

mock.module("@/components/layout/Breadcrumbs", () => ({
  Breadcrumbs: () => null,
}));
mock.module("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
  redirect: () => {
    throw new Error("redirect");
  },
  useRouter: () => ({ replace: mock() }),
  usePathname: () => "/project/7/samples",
  useSearchParams: () => new URLSearchParams(),
}));

const { default: SamplesPage } = await import("./samples");
const { InventoryPage } = await import("@/components/inventory/InventoryPage");

const session = (
  id: number,
  name: string,
  trackId: number | null
): SessionSummary => ({
  id,
  name,
  daw: "ableton",
  dawName: null,
  trackId,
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

const KICK = "/Users/demo/Samples/Shared Kick.wav";
const USAGE = [
  usage(KICK, [1, 2]),
  usage("/Users/demo/Samples/Lost Hat.wav", [1], { missing: true }),
  usage("/Library/Core/Drums/Core Clap.wav", [1, 2], { kind: "library" }),
];

const OPEN_SESSIONS: SampleSession[] = [
  {
    id: 2,
    name: "Invented Set B",
    daw: "ableton",
    dawName: "Ableton Live",
    updatedAt: "2026-09-01T00:00:00.000Z",
    trackId: null,
    trackTitle: null,
    status: "present",
  },
];

type Params = Record<string, string | string[] | undefined>;

const pageOf = async (searchParams: Params = {}) =>
  (await SamplesPage({ projectId: 7, searchParams })) as ReactElement<
    ComponentProps<typeof InventoryPage>
  >;

const renderPage = async (searchParams: Params = {}) =>
  render(
    <InventoryPage {...(await pageOf(searchParams)).props} web={undefined} />
  );

const webOf = async (searchParams: Params = {}) =>
  (await pageOf(searchParams)).props.web;

const rowTexts = (container: HTMLElement) =>
  [...container.querySelectorAll("a")]
    .filter((link) => !link.closest("header"))
    .map((link) => link.textContent ?? "");

beforeEach(() => {
  cleanup();
  for (const fn of [
    getProjectSamples,
    getSampleSessions,
    cachedProject,
    cachedSessionSummaries,
    cachedTrackSummaries,
  ]) {
    fn.mockReset();
  }
  cachedProject.mockResolvedValue({ id: 7, name: "Invented Project" });
  getProjectSamples.mockResolvedValue(USAGE);
  cachedSessionSummaries.mockResolvedValue([
    session(1, "Invented Set A", 3),
    session(2, "Invented Set B", null),
  ]);
  cachedTrackSummaries.mockResolvedValue([
    { id: 3, title: "Invented Track" } as TrackSummary,
  ]);
  getSampleSessions.mockResolvedValue(OPEN_SESSIONS);
  policies = DEFAULT_POLICIES;
});

describe("SamplesPage", () => {
  test("says how many library samples are hidden, with a way to show them", async () => {
    const hidden = await renderPage({ show: "missing" });
    expect(hidden.container.textContent).toContain(
      "1 missing · 1 library sample hidden"
    );
    expect(
      hidden
        .getByRole("link", { name: "Show library samples" })
        .getAttribute("href")
    ).toBe("/project/7/samples?show=missing&library=1");
    hidden.unmount();

    const shown = await renderPage({ library: "1" });
    expect(shown.container.textContent).not.toContain("hidden");
  });

  test("filters ?show=missing and ?library=1, and falls back unknown ?show= to all", async () => {
    const missing = await renderPage({ show: "missing" });
    expect(rowTexts(missing.container)).toEqual([
      expect.stringContaining("Lost Hat.wav"),
    ]);
    expect(getSampleSessions).not.toHaveBeenCalled();
    missing.unmount();

    const unknown = await renderPage({ show: "everything" });
    expect(rowTexts(unknown.container)).toHaveLength(2);
    unknown.unmount();

    const withLib = await renderPage({ library: "1" });
    expect(rowTexts(withLib.container)).toHaveLength(3);
  });

  test("applies viewer defaults on a bare URL and lets ?library=0&show=all override them", async () => {
    const samples = DEFAULT_POLICIES.shell.inventoryDefaults.samples;
    policies = {
      ...DEFAULT_POLICIES,
      shell: {
        ...DEFAULT_POLICIES.shell,
        inventoryDefaults: {
          ...DEFAULT_POLICIES.shell.inventoryDefaults,
          samples: { ...samples, show: "missing", library: true },
        },
      },
    };

    const bare = await renderPage();
    expect(rowTexts(bare.container)).toEqual([
      expect.stringContaining("Lost Hat.wav"),
    ]);
    bare.unmount();

    const off = await renderPage({ library: "0", show: "all" });
    expect(rowTexts(off.container)).toHaveLength(2);
  });

  test("still draws the web when the track-summary read fails and omits it when no samples exist", async () => {
    cachedTrackSummaries.mockResolvedValue({ error: "boom", code: "internal" });
    const { web } = await (await webOf())!.layout();
    const sets = web.nodes.filter((node) => node.shape === "circle");
    expect(sets).toHaveLength(2);
    expect(sets.every((node) => node.meta === undefined)).toBe(true);

    getProjectSamples.mockResolvedValue([]);
    expect(await webOf()).toBeUndefined();
  });

  test("fetches and renders the selected sample's sessions on ?sample= and preserves ?stock=1 on links", async () => {
    const selected = await renderPage({ sample: KICK, stock: "1" });
    expect(getSampleSessions).toHaveBeenCalledWith(7, KICK);
    expect(rowTexts(selected.container)).toContainEqual(
      expect.stringContaining("Invented Set B")
    );
    const row = [...selected.container.querySelectorAll("a")].find((link) =>
      link.textContent?.includes("Shared Kick.wav")
    );
    expect(row?.getAttribute("href")).toContain("stock=1");
  });
});
