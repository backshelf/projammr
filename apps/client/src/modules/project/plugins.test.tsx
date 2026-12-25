import { beforeEach, describe, expect, mock, test } from "bun:test";
import { render } from "@testing-library/react";
import type {
  PluginSession,
  PluginUsage,
  SessionSummary,
  TrackSummary,
} from "@workspace/api/api";
import type { ComponentProps, ReactElement } from "react";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";

mock.module("server-only", () => ({}));
mock.module("@/lib/inventory-map", () => ({
  inventoryMapOpen: async () => false,
}));

mock.module("@/lib/policies/server", () => ({
  cachedPolicies: async () => DEFAULT_POLICIES,
}));

const getProjectPlugins = mock();
const getPluginSessions = mock();
mock.module("@/actions/projects", () => ({
  getProjectPlugins,
  getPluginSessions,
  getProjectSamples: mock(),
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
  usePathname: () => "/project/7/plugins",
  useSearchParams: () => new URLSearchParams(),
}));

const { default: PluginsPage } = await import("./plugins");
const { InventoryPage } = await import("@/components/inventory/InventoryPage");

const session = (id: number): SessionSummary => ({
  id,
  name: `Invented Set ${id}`,
  daw: "ableton",
  dawName: null,
  trackId: id === 1 ? 3 : null,
  trackTitle: null,
  main: false,
  updatedAt: "2026-09-01T00:00:00.000Z",
  archived: false,
});

const device = (
  name: string,
  sessionIds: number[],
  extra: Partial<PluginUsage> = {}
): PluginUsage => ({
  name,
  sessions: sessionIds.length,
  tracks: sessionIds.length,
  sessionIds,
  sessionTracks: sessionIds.map(() => 1),
  origin: "builtin",
  ...extra,
});

const SESSIONS = Array.from({ length: 10 }, (_, i) => session(i + 1));
const USAGE = [
  device(
    "Echo",
    SESSIONS.map((s) => s.id)
  ),
  ...Array.from({ length: 5 }, (_, i) =>
    device(`Invented Verb ${i + 1}`, [2 * i + 1, 2 * i + 2], {
      origin: "plugin",
      host: "vst3",
      sessionTracks: [3, 1],
    })
  ),
];

type Params = Record<string, string | string[] | undefined>;

const pageOf = async (searchParams: Params = {}) =>
  (await PluginsPage({ projectId: 7, searchParams })) as ReactElement<
    ComponentProps<typeof InventoryPage>
  >;

const webOf = async (searchParams: Params = {}) =>
  (await pageOf(searchParams)).props.web;

beforeEach(() => {
  for (const fn of [
    getProjectPlugins,
    getPluginSessions,
    cachedProject,
    cachedSessionSummaries,
    cachedTrackSummaries,
  ]) {
    fn.mockReset();
  }
  cachedProject.mockResolvedValue({ id: 7, name: "Invented Project" });
  getProjectPlugins.mockResolvedValue(USAGE);
  cachedSessionSummaries.mockResolvedValue(SESSIONS);
  cachedTrackSummaries.mockResolvedValue([
    { id: 3, title: "Invented Track" } as TrackSummary,
  ]);
  getPluginSessions.mockResolvedValue([] satisfies PluginSession[]);
});

describe("PluginsPage", () => {
  test("parks stock devices by default, draws them on ?stock=1, and preserves stock=1 on row links", async () => {
    const defaultWeb = await webOf();
    const { web: drawing, stock } = await defaultWeb!.layout();
    expect(stock.map((item) => [item.label, item.sets])).toEqual([
      ["Echo", 10],
    ]);
    expect(
      drawing.nodes.filter((node) => node.shape === "square")
    ).toHaveLength(5);
    expect(defaultWeb?.toggleHref).toBe("/project/7/plugins?stock=1");

    const stockWeb = await webOf({ stock: "1", device: "Echo" });
    const { web: withStock } = await stockWeb!.layout();
    expect(withStock.nodes.some((node) => node.id === "item:Echo")).toBe(true);
    expect(stockWeb?.toggleHref).toBe("/project/7/plugins?device=Echo");

    const page = await pageOf({ stock: "1" });
    const { container } = render(
      <InventoryPage {...page.props} web={undefined} />
    );
    const row = [...container.querySelectorAll("a")].find((link) =>
      link.textContent?.includes("Invented Verb 1")
    );
    expect(row?.getAttribute("href")).toBe(
      "/project/7/plugins?stock=1&device=Invented+Verb+1"
    );
  });

  test("filters the web by origin tab and omits the web when no devices exist", async () => {
    const { web } = await (await webOf({ origin: "builtin" }))!.layout();
    expect(web.nodes).toEqual([]);

    getProjectPlugins.mockResolvedValue([]);
    expect(await webOf()).toBeUndefined();
  });
});
