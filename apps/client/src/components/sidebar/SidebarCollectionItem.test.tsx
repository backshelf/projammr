import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { waitFor } from "@workspace/test/wait-for";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { SidebarProvider } from "@workspace/ui/components/sidebar";
import type { ComponentProps } from "react";
import type {
  CollectionSummary,
  CollectionTrackSummary,
} from "@workspace/api/api";

// `mock.module` is not hoisted: it must run before `./SidebarCollectionItem` is
// imported, since that import is what evaluates `next/link` and `client-api`.
mock.module("next/link", () => ({
  __esModule: true,
  default: function StubLink({
    href,
    children,
    ...rest
  }: ComponentProps<"a"> & { href: unknown }) {
    return (
      <a
        href={typeof href === "string" ? href : JSON.stringify(href)}
        {...rest}
      >
        {children}
      </a>
    );
  },
  // Not a real hook, just a stub matching the shape `next/link` exports.
  useLinkStatus: () => ({ pending: false }),
}));

const clientGetCollectionTrackSummaries = mock();
const clientApi = await import("@/lib/client-api");
mock.module("@/lib/client-api", () => ({
  ...clientApi,
  clientGetCollectionTrackSummaries,
}));
mock.module("@/components/music-player/PlayAffordance", () => ({
  PlayAffordance: ({ title }: { title?: string }) => (
    <button type="button">{`Play ${title}`}</button>
  ),
}));

const { SidebarCollectionItem } = await import("./SidebarCollectionItem");
const { applyMutation, defineMutation } = await import("@/lib/mutation");
const collectionTracksChanged = () =>
  defineMutation(async () => ({ ok: true }) as const, ["collection-tracks"]);

afterEach(cleanup);

const collection: CollectionSummary = {
  id: 1,
  title: "Demos",
  image: null,
  projectId: 7,
  statusId: null,
  archivedAt: null,
  releaseDate: null,
  updatedAt: "2026-01-01T00:00:00.000Z",
  trackCount: 1,
  artwork: null,
  hasPlayableAudio: true,
};

const track: CollectionTrackSummary = {
  id: 11,
  title: "Track One",
  trackNumber: null,
  image: null,
  archivedAt: null,
  artwork: null,
  hasPlayableAudio: true,
};

function renderItem() {
  return render(
    <SidebarProvider>
      <SidebarCollectionItem collection={collection} projectId={7} />
    </SidebarProvider>,
    { wrapper: MotionProvider }
  );
}

/** Opens the disclosure by driving its trigger — there is no `open` prop. */
async function openItem() {
  fireEvent.click(screen.getByRole("button"));
  await screen.findByText("Track One");
}

describe("SidebarCollectionItem", () => {
  beforeEach(() => {
    clientGetCollectionTrackSummaries.mockReset();
  });

  it("names its disclosure after the collection and what pressing it does", async () => {
    clientGetCollectionTrackSummaries.mockResolvedValue([track]);
    renderItem();

    const expand = screen.getByRole("button", { name: "Expand Demos" });
    fireEvent.click(expand);
    await screen.findByText("Track One");

    expect(screen.getByRole("button", { name: "Collapse Demos" })).toBeTruthy();
  });

  it("refetches its tracks when collection-tracks is invalidated", async () => {
    clientGetCollectionTrackSummaries.mockResolvedValue([track]);
    renderItem();

    await openItem();
    expect(clientGetCollectionTrackSummaries).toHaveBeenCalledTimes(1);

    await act(async () => {
      await applyMutation(collectionTracksChanged(), { refresh() {} });
    });

    await waitFor(() =>
      expect(clientGetCollectionTrackSummaries).toHaveBeenCalledTimes(2)
    );
  });

  it("unsubscribes on unmount", async () => {
    clientGetCollectionTrackSummaries.mockResolvedValue([track]);
    const { unmount } = renderItem();

    await openItem();
    expect(clientGetCollectionTrackSummaries).toHaveBeenCalledTimes(1);

    unmount();

    await act(async () => {
      await applyMutation(collectionTracksChanged(), { refresh() {} });
    });

    expect(clientGetCollectionTrackSummaries).toHaveBeenCalledTimes(1);
  });

  it("shows a quiet empty state when a collection has no tracks", async () => {
    clientGetCollectionTrackSummaries.mockResolvedValue([]);
    renderItem();

    fireEvent.click(screen.getByRole("button", { name: "Expand Demos" }));
    expect(await screen.findByText("No tracks")).toBeTruthy();
  });
});
