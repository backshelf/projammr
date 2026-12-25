import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { SidebarProvider } from "@workspace/ui/components/sidebar";
import type { CollectionSummary } from "@workspace/api/api";
import type { ComponentProps, ReactNode } from "react";

mock.module("next/link", () => ({
  __esModule: true,
  default: function StubLink({
    href,
    children,
    ...rest
  }: ComponentProps<"a"> & { href: unknown }) {
    return (
      <a href={typeof href === "string" ? href : ""} {...rest}>
        {children}
      </a>
    );
  },
  useLinkStatus: () => ({ pending: false }),
}));
mock.module("@/components/music-player/PlayAffordance", () => ({
  PlayAffordance: ({ title }: { title?: string }) => (
    <button type="button">{`Play ${title}`}</button>
  ),
}));
const clientApi = await import("@/lib/client-api");
mock.module("@/lib/client-api", () => ({
  ...clientApi,
  clientGetCollectionTrackSummaries: mock(),
}));

const { SidebarCollections, SidebarRecentTracks } =
  await import("./SidebarRecents");
const { DEFAULT_POLICIES } = await import("@/lib/policies/policies");
const { PoliciesProvider } = await import("@/lib/policies/provider");
type ShellPolicy = import("@/lib/policies/shell").ShellPolicy;

afterEach(cleanup);

function Shell({
  shell,
  children,
}: {
  shell: Partial<ShellPolicy>;
  children: ReactNode;
}) {
  const policies = {
    ...DEFAULT_POLICIES,
    shell: { ...DEFAULT_POLICIES.shell, ...shell },
  };
  return (
    <MotionProvider>
      <SidebarProvider>
        <PoliciesProvider policies={policies}>{children}</PoliciesProvider>
      </SidebarProvider>
    </MotionProvider>
  );
}

const track = (id: number, archived = false) => ({
  id,
  title: `Track ${id}`,
  artwork: null,
  lastSaveAt: null,
  archivedAt: archived ? "2026-09-01T00:00:00.000Z" : null,
  hasPlayableAudio: true,
});
const tracks = [track(1), track(2, true), track(3), track(4)];

const labels = () =>
  screen
    .getAllByRole("link")
    .map((link) => link.textContent)
    .filter((text) => !text?.startsWith("Show all"));

describe("SidebarRecents", () => {
  it("re-slices recent tracks live when recentItems or recentsSkipArchived changes", () => {
    const list = (
      <SidebarRecentTracks
        tracks={tracks}
        projectId={7}
        hrefAll="/t"
        allLabel="Show all tracks"
      />
    );
    const view = render(
      <Shell shell={{ recentItems: 2, recentsSkipArchived: true }}>
        {list}
      </Shell>
    );
    expect(labels()).toEqual(["Track 1", "Track 3"]);

    view.rerender(
      <Shell shell={{ recentItems: 3, recentsSkipArchived: true }}>
        {list}
      </Shell>
    );
    expect(labels()).toEqual(["Track 1", "Track 3", "Track 4"]);

    view.rerender(
      <Shell shell={{ recentItems: 2, recentsSkipArchived: false }}>
        {list}
      </Shell>
    );
    expect(labels()).toEqual(["Track 1", "Track 2"]);
  });

  it("re-orders collections live on policy change and holds every collection in one list", () => {
    const collection = (id: number, title: string, updatedAt: string) =>
      ({
        id,
        title,
        releaseDate: null,
        updatedAt,
        artwork: null,
      }) as unknown as CollectionSummary;
    const collections = [
      collection(1, "Bravo", "2026-09-01T00:00:00.000Z"),
      collection(2, "Alpha", "2026-08-01T00:00:00.000Z"),
      collection(3, "Charlie", "2026-09-10T00:00:00.000Z"),
    ];

    const list = <SidebarCollections collections={collections} projectId={7} />;
    const view = render(
      <Shell shell={{ sidebarCollectionOrder: "title" }}>{list}</Shell>
    );
    expect(labels()).toEqual(["Alpha", "Bravo", "Charlie"]);

    const domList = screen.getByRole("list");
    expect(within(domList).getAllByRole("listitem")).toHaveLength(
      collections.length
    );

    view.rerender(
      <Shell shell={{ sidebarCollectionOrder: "edited" }}>{list}</Shell>
    );
    expect(labels()).toEqual(["Charlie", "Bravo", "Alpha"]);
  });
});
