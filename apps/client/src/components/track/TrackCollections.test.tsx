import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

let canEdit = true;
mock.module("@/hooks/use-project-role", () => ({
  useProjectRole: () => ({ can: () => canEdit }),
}));

type RemoveInput = {
  collectionId: number;
  trackIds: number[];
  router: { refresh: () => void };
};
const removeTracksFromCollection = mock(async (input: RemoveInput) => {
  input.router.refresh();
  return { ok: true as const, message: "Removed" };
});
mock.module("@/entities/collection/membership", () => ({
  removeTracksFromCollection,
}));
mock.module("@/lib/action-toast", () => ({ toastActionResult: mock() }));

const router = { refresh: mock(), replace: mock(), push: mock() };
mock.module("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/project/7/track/42",
}));

const { TrackCollections } = await import("./TrackCollections");

const props = {
  projectId: 7,
  trackId: 42,
  title: "Demo",
  collections: [
    { id: 1, title: "EP" },
    { id: 2, title: "Album" },
  ],
};

afterEach(() => {
  cleanup();
  canEdit = true;
  removeTracksFromCollection.mockClear();
  router.refresh.mockClear();
  router.replace.mockClear();
});

const remove = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

describe("TrackCollections", () => {
  it("takes the track off one collection and leaves the others", async () => {
    render(<TrackCollections {...props} />);
    await remove("Remove from Album");

    expect(removeTracksFromCollection.mock.calls[0]![0]).toMatchObject({
      collectionId: 2,
      trackIds: [42],
    });
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("moves to the track's own page when it leaves the collection the URL names", async () => {
    render(<TrackCollections {...props} viaCollectionId={1} />);
    await remove("Remove from EP");

    expect(router.replace).toHaveBeenCalledWith("/project/7/track/42");
  });

  it("shows a viewer the collections with no way to remove", () => {
    canEdit = false;
    render(<TrackCollections {...props} />);
    expect(screen.getByRole("link", { name: "EP" })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
