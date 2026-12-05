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
const toastSuccess = mock();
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

const SESSIONS: SessionSummary[] = [
  {
    id: 42,
    name: "Midnight_v4.als",
    daw: "Ableton Live",
    trackId: null,
    main: false,
  } as unknown as SessionSummary,
];

const getSessionSummariesMock = mock<
  (projectId: number) => Promise<SessionSummary[] | ActionError>
>(async () => SESSIONS);
const assignSessionToTrackMock = mock<
  (sessionId: number, trackId: number) => Promise<{ ok: boolean } | ActionError>
>(async () => ({ ok: true }));

mock.module("@/actions/sessions", () => ({
  getSessionSummaries: getSessionSummariesMock,
  assignSessionToTrack: assignSessionToTrackMock,
}));

mock.module("@/actions/projects", () => ({
  getCollectionSummaries: mock(async () => []),
}));

mock.module("@/actions/tracks", () => ({
  getTrackSummaries: mock(async () => []),
}));

mock.module("sonner", () => ({
  toast: Object.assign(mock(), { error: toastError, success: toastSuccess }),
}));

const { SessionPicker } = await import("./pickers");

describe("SessionPicker", () => {
  beforeEach(() => {
    routerRefresh.mockClear();
    toastSuccess.mockClear();
    toastError.mockClear();
    getSessionSummariesMock.mockClear();
    assignSessionToTrackMock.mockClear();
    assignSessionToTrackMock.mockImplementation(async () => ({ ok: true }));
  });

  afterEach(() => {
    cleanup();
  });

  it("invalidates track-sessions and invokes onPicked after linking a session", async () => {
    const invalidated = mock();
    const unsub = onInvalidated("track-sessions", invalidated);
    const onPicked = mock();

    try {
      render(<SessionPicker trackId={10} onPicked={onPicked} />);

      const row = await screen.findByText("Midnight_v4.als");
      fireEvent.click(row);

      await waitFor(() => {
        expect(assignSessionToTrackMock).toHaveBeenCalledWith(42, 10);
      });
      await waitFor(() => {
        expect(invalidated).toHaveBeenCalledTimes(1);
      });
      expect(onPicked).toHaveBeenCalledWith(SESSIONS[0]);
      expect(toastSuccess).toHaveBeenCalledTimes(1);
    } finally {
      unsub();
    }
  });

  it("does not invalidate track-sessions or invoke onPicked on assignment failure", async () => {
    const invalidated = mock();
    const unsub = onInvalidated("track-sessions", invalidated);
    const onPicked = mock();
    assignSessionToTrackMock.mockResolvedValueOnce({
      error: "Failed to link",
      status: 500,
    });

    try {
      render(<SessionPicker trackId={10} onPicked={onPicked} />);

      const row = await screen.findByText("Midnight_v4.als");
      fireEvent.click(row);

      await waitFor(() => {
        expect(toastError).toHaveBeenCalledWith("Failed to link");
      });
      expect(invalidated).not.toHaveBeenCalled();
      expect(onPicked).not.toHaveBeenCalled();
    } finally {
      unsub();
    }
  });
});
