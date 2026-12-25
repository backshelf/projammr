import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { ENTITY_COMMANDS } from "@/components/commands/entity";
import { EntitySurfaceProvider } from "@/components/commands/entity-surface";
import { CommandRegistry } from "@/components/commands/provider";
import type { ActionContext } from "@/components/commands/types";
import { DEFAULT_FEEDBACK } from "@/lib/policies/shell";

mock.module("server-only", () => ({}));
type ArchiveInput = {
  projectId: number;
  selection: { ids: number[] };
  title?: string;
  router: unknown;
};

const archiveResult = { ok: true as const, message: "Archived Demo" };
type ArchiveCommand = (input: ArchiveInput) => Promise<typeof archiveResult>;
const archiveTracks = mock<ArchiveCommand>(async () => archiveResult);
const unarchiveTracks = mock<ArchiveCommand>(async () => archiveResult);
mock.module("@/entities/track/archive", () => ({
  archiveTracks,
  unarchiveTracks,
}));

const archiveCollections = mock<ArchiveCommand>(async () => archiveResult);
const unarchiveCollections = mock<ArchiveCommand>(async () => archiveResult);
mock.module("@/entities/collection/archive", () => ({
  archiveCollections,
  unarchiveCollections,
}));

const toastActionResult = mock();
mock.module("@/lib/action-toast", () => ({ toastActionResult }));

let deleteAnswer: "ok" | "fail" = "ok";
const deletePaths: unknown[] = [];
const restores: unknown[] = [];
mock.module("@/lib/browser-api", () => ({
  browserApi: {
    POST: async (_path: string, { body }: { body: unknown }) => {
      restores.push(body);
      return {
        data: {
          restored: [{ kind: "track", id: 42 }],
          lost: { collections: 0, sessions: 0, lyrics: 0 },
        },
        response: new Response(),
      };
    },
    DELETE: (path: string, init: unknown) => {
      deletePaths.push({ path, init });
      return Promise.resolve(
        deleteAnswer === "ok"
          ? { response: new Response(null, { status: 204 }) }
          : {
              error: { error: "Nope" },
              response: new Response(JSON.stringify({ error: "Nope" }), {
                status: 500,
                headers: { "content-type": "application/json" },
              }),
            }
      );
    },
  },
}));

const push = mock();
const refresh = mock();
const router = { push, refresh };
mock.module("next/navigation", () => ({
  useRouter: () => router,
}));

const toastError = mock();
mock.module("sonner", () => ({
  toast: { error: toastError },
}));

const { LifecycleRailActions, UnarchiveAction } =
  await import("./ArchiveActions");

const trackRef = {
  kind: "track" as const,
  projectId: 7,
  id: 42,
  title: "Demo",
};

afterEach(() => {
  cleanup();
  for (const fn of [
    archiveTracks,
    unarchiveTracks,
    toastActionResult,
    push,
    refresh,
    toastError,
  ]) {
    fn.mockClear();
  }
  deletePaths.length = 0;
  restores.length = 0;
  deleteAnswer = "ok";
});

async function confirmDelete() {
  fireEvent.click(screen.getByRole("button", { name: "Delete track" }));
  const confirm = await screen.findByRole("button", { name: "Move to trash" });
  await act(async () => {
    fireEvent.click(confirm);
  });
}

describe("LifecycleRailActions", () => {
  it("archives a live track, hides Archive when already archived, and unarchives via UnarchiveAction", async () => {
    const { rerender } = render(
      <LifecycleRailActions {...trackRef} archived={false} />
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Archive track" }));
    });
    expect(archiveTracks).toHaveBeenCalledTimes(1);
    expect(archiveTracks.mock.calls[0]![0]).toMatchObject({
      projectId: 7,
      selection: { ids: [42] },
      title: "Demo",
      router,
    });
    expect(toastActionResult).toHaveBeenCalledWith(
      archiveResult,
      DEFAULT_FEEDBACK.undoWindowMs
    );

    rerender(<LifecycleRailActions {...trackRef} archived />);
    expect(screen.queryByRole("button", { name: "Archive track" })).toBeNull();

    rerender(<UnarchiveAction {...trackRef} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Unarchive" }));
    });
    expect(unarchiveTracks.mock.calls[0]![0]).toMatchObject({
      selection: { ids: [42] },
      title: "Demo",
    });
  });

  it("archives and unarchives a collection as a collection", async () => {
    const row = {
      kind: "collection" as const,
      projectId: 7,
      id: 3,
      title: "Shelved EP",
    };
    const { rerender } = render(
      <LifecycleRailActions {...row} archived={false} />
    );

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Archive collection" })
      );
    });
    expect(archiveCollections.mock.calls[0]![0]).toMatchObject({
      projectId: 7,
      selection: { ids: [3] },
      title: "Shelved EP",
    });

    rerender(<UnarchiveAction {...row} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Unarchive" }));
    });
    expect(unarchiveCollections).toHaveBeenCalledTimes(1);
    expect(archiveTracks).not.toHaveBeenCalled();
  });

  it("confirms before deleting, then lands on the tracks list without refreshing the deleted page", async () => {
    render(<LifecycleRailActions {...trackRef} archived={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Delete track" }));
    expect(await screen.findByText("Delete Demo?")).toBeTruthy();
    expect(screen.getByText(/can be restored for 30 days/)).toBeTruthy();
    expect(deletePaths).toHaveLength(0);

    const confirm = screen.getByRole("button", { name: "Move to trash" });
    await act(async () => {
      fireEvent.click(confirm);
    });

    expect(deletePaths).toEqual([
      { path: "/api/tracks/{id}", init: { params: { path: { id: "42" } } } },
    ]);
    const [result, undoWindowMs] = toastActionResult.mock.lastCall!;
    expect(result.message).toBe("Moved Demo to the trash");
    expect(undoWindowMs).toBe(DEFAULT_FEEDBACK.undoWindowMs);
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/project/7/track/all");
    expect(refresh).not.toHaveBeenCalled();

    expect(await result.undo()).toEqual({ ok: true, message: "Restored Demo" });
    expect(restores).toEqual([{ items: [{ kind: "track", id: 42 }] }]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("stays on the page with an error toast when the delete fails", async () => {
    deleteAnswer = "fail";
    render(<LifecycleRailActions {...trackRef} archived={false} />);

    await confirmDelete();

    expect(toastError).toHaveBeenCalledWith("Could not delete Demo: Nope");
    expect(toastActionResult).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("the delete key", () => {
  const CONTEXT = { router } as unknown as ActionContext;

  function onTrackPage() {
    return render(
      <CommandRegistry commands={ENTITY_COMMANDS} context={CONTEXT}>
        <EntitySurfaceProvider previousHref={null} nextHref={null}>
          <LifecycleRailActions {...trackRef} archived={false} />
        </EntitySurfaceProvider>
      </CommandRegistry>
    );
  }

  function pressDelete() {
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Backspace",
          metaKey: true,
          ctrlKey: true,
        })
      );
    });
  }

  it("asks the delete gate's confirm before deleting anything", async () => {
    onTrackPage();

    pressDelete();

    expect(await screen.findByText("Delete Demo?")).toBeTruthy();
    expect(deletePaths).toHaveLength(0);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Move to trash" }));
    });
    expect(deletePaths).toHaveLength(1);
    expect(push).toHaveBeenCalledWith("/project/7/track/all");
  });

  it("does nothing on a page without the entity provider", () => {
    render(
      <CommandRegistry commands={ENTITY_COMMANDS} context={CONTEXT}>
        <LifecycleRailActions {...trackRef} archived={false} />
      </CommandRegistry>
    );

    pressDelete();

    expect(screen.queryByText("Delete Demo?")).toBeNull();
    expect(deletePaths).toHaveLength(0);
  });
});
