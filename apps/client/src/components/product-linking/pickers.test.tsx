import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { onInvalidated } from "@/lib/mutation";
import type { ActionError, SessionSummary } from "@workspace/api/api";

const routerRefresh = mock();
const toastSuccess = mock<(...args: unknown[]) => number>(() => 1);
const toastError = mock();

mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: mock(),
    replace: mock(),
    refresh: routerRefresh,
  }),
}));

mock.module("@/hooks/use-project-role", () => ({
  useProject: () => ({ id: 5, role: "owner" }),
}));

const inventedSet = (over: Partial<SessionSummary>): SessionSummary => ({
  id: 42,
  name: "Midnight_v4.als",
  daw: "ableton",
  dawName: "Ableton Live",
  trackId: null,
  trackTitle: null,
  main: false,
  updatedAt: "2026-09-01T00:00:00.000Z",
  archived: false,
  ...over,
});
const FREE = inventedSet({});
const TAKEN = inventedSet({
  id: 41,
  name: "Halogen 2",
  trackId: 7,
  trackTitle: "Halogen",
  main: true,
});

const getSessionSummariesMock = mock<
  (projectId: number) => Promise<SessionSummary[] | ActionError>
>(async () => [TAKEN, FREE]);
mock.module("@/actions/sessions", () => ({
  getSessionSummaries: getSessionSummariesMock,
}));

const assignMock = mock<
  (
    api: unknown,
    id: number,
    body: unknown
  ) => Promise<{ track: { id: number; title: string } } | ActionError>
>(async () => ({ track: { id: 10, title: "Nightfall" } }));
const sessionApi = await import("@/entities/session/api");
mock.module("@/entities/session/api", () => ({
  ...sessionApi,
  assignSession: assignMock,
}));
const patchMock = mock<(...args: unknown[]) => Promise<{ id: number }>>(
  async () => ({ id: 41 })
);
mock.module("@/entities/api", () => ({
  ENTITY_API: { session: { patch: patchMock } },
}));

mock.module("@/actions/projects", () => ({
  getCollectionSummaries: mock(async () => []),
}));

mock.module("@/actions/tracks", () => ({
  getTrackSummaries: mock(async () => []),
}));

mock.module("sonner", () => ({
  toast: Object.assign(mock(), {
    error: toastError,
    success: toastSuccess,
    dismiss: mock(),
  }),
}));

const { SessionPicker } = await import("./pickers");

describe("SessionPicker", () => {
  beforeEach(() => {
    toastSuccess.mockClear();
    toastError.mockClear();
    assignMock.mockClear();
    patchMock.mockClear();
  });

  afterEach(cleanup);

  it("lists sets on no track first, and names the track the others are on", async () => {
    render(<SessionPicker trackId={10} />);
    await screen.findByText("Midnight_v4.als");
    expect(
      screen.getAllByRole("listitem").map((row) => row.textContent)
    ).toEqual([
      "Midnight_v4.alsAbleton Live",
      "Halogen 2MainAbleton Live · on Halogen",
    ]);
  });

  it("links a free set at once and tells its readers", async () => {
    const invalidated = mock();
    const unsub = onInvalidated("track-sessions", invalidated);
    const onPicked = mock();
    try {
      render(<SessionPicker trackId={10} onPicked={onPicked} />);
      fireEvent.click(await screen.findByText("Midnight_v4.als"));

      await waitFor(() => expect(onPicked).toHaveBeenCalledWith(FREE));
      expect(assignMock.mock.calls[0]!.slice(1)).toEqual([42, { trackId: 10 }]);
      expect(invalidated).toHaveBeenCalledTimes(1);
      expect(toastSuccess.mock.calls[0]![0]).toBe(
        'Linked "Midnight_v4.als" to "Nightfall"'
      );
    } finally {
      unsub();
    }
  });

  it("asks before taking a set off another track, and can put it back as it was", async () => {
    render(<SessionPicker trackId={10} />);
    fireEvent.click(await screen.findByText("Halogen 2"));
    const question = (await screen.findByText("Move from Halogen?")).closest(
      "[data-slot='alert-dialog-content']"
    )!;
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(question.hasAttribute("data-closed")).toBe(true)
    );
    expect(assignMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Halogen 2"));
    fireEvent.click(await screen.findByRole("button", { name: "Move set" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(1));
    expect(assignMock.mock.calls[0]!.slice(1)).toEqual([41, { trackId: 10 }]);

    const { action } = toastSuccess.mock.calls[0]![1] as {
      action: { onClick: (event: unknown) => void };
    };
    action.onClick({ preventDefault() {} });
    await waitFor(() => expect(patchMock).toHaveBeenCalledTimes(1));
    expect(patchMock.mock.calls[0]!.slice(1)).toEqual([
      41,
      { trackId: 7, main: true },
    ]);
  });

  it("keeps the picker open and says why when linking fails", async () => {
    const onPicked = mock();
    assignMock.mockResolvedValueOnce({ error: "Failed to link", status: 500 });
    render(<SessionPicker trackId={10} onPicked={onPicked} />);
    fireEvent.click(await screen.findByText("Midnight_v4.als"));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Failed to link")
    );
    expect(onPicked).not.toHaveBeenCalled();
  });
});
