import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import * as clientApi from "@/lib/client-api";
import { onInvalidated } from "@/lib/mutation";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import type { TrackSummary } from "@workspace/api/api";
import { TooltipProvider } from "@workspace/ui/components/tooltip";
import type { ReactNode } from "react";
import type { UnassignedSetItem } from "./UnassignedSetsList";

const routerPush = mock();
const routerRefresh = mock();

mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: routerPush,
    refresh: routerRefresh,
  }),
}));

mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({
    href,
    children,
    ...props
  }: React.ComponentProps<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

type ApiCall = {
  path: string;
  init?: { params?: { path?: Record<string, string> }; body?: unknown };
};

let nextUnassignTrackRemoved = true;
let holdAssign: (() => void) | null = null;
let assignPending = false;
let assignError: string | null = null;
let patchError: string | null = null;

const postCalls: ApiCall[] = [];
const patchCalls: ApiCall[] = [];
const deleteCalls: ApiCall[] = [];

const browserPostMock = mock(
  async (
    path: string,
    init?: { params?: { path?: Record<string, string> }; body?: unknown }
  ) => {
    postCalls.push({ path, init });

    if (path === "/api/sessions/{id}/assign") {
      if (assignPending) {
        await new Promise<void>((resolve) => {
          holdAssign = resolve;
        });
      }
      if (assignError) {
        return {
          error: { error: assignError },
          response: new Response(null, { status: 500 }),
        };
      }
      const body = init?.body as
        { trackId: number } | { createTrack: { title: string } };
      const sessionId = Number(init?.params?.path?.id);
      if ("createTrack" in body) {
        const data = {
          session: { id: sessionId, trackId: 99, main: true },
          track: { id: 99, title: body.createTrack.title },
          createdTrack: true,
        };
        return { data, response: new Response(null, { status: 200 }) };
      }
      const track = TRACKS.find((t) => t.id === body.trackId);
      const data = {
        session: { id: sessionId, trackId: body.trackId, main: true },
        track: { id: body.trackId, title: track?.title ?? "Track" },
        createdTrack: false,
      };
      return { data, response: new Response(null, { status: 200 }) };
    }

    if (path === "/api/sessions/{id}/unassign") {
      const sessionId = Number(init?.params?.path?.id);
      const body = (init?.body ?? {}) as { revertCreatedTrackId?: number };
      const data = {
        session: { id: sessionId, trackId: null, main: false },
        trackRemoved:
          body.revertCreatedTrackId !== undefined
            ? nextUnassignTrackRemoved
            : false,
      };
      return { data, response: new Response(null, { status: 200 }) };
    }

    throw new Error(`Unexpected POST ${path}`);
  }
);

const browserPatchMock = mock(
  async (
    path: string,
    init?: { params?: { path?: Record<string, string> }; body?: unknown }
  ) => {
    patchCalls.push({ path, init });
    if (patchError) {
      return {
        error: { error: patchError },
        response: new Response(null, { status: 500 }),
      };
    }
    const id = Number(init?.params?.path?.id);
    return {
      data: { id, ...(init?.body as object) },
      response: new Response(null, { status: 200 }),
    };
  }
);

const browserDeleteMock = mock(
  async (
    path: string,
    init?: { params?: { path?: Record<string, string> }; body?: unknown }
  ) => {
    deleteCalls.push({ path, init });
    return {
      data: undefined,
      response: new Response(null, { status: 204 }),
    };
  }
);

mock.module("@/lib/browser-api", () => ({
  browserApi: {
    GET: mock(),
    POST: browserPostMock,
    PATCH: browserPatchMock,
    PUT: mock(),
    DELETE: browserDeleteMock,
  },
}));

const toastSuccessCalls: {
  message: string;
  options?: {
    action?: { label: string; onClick: () => void };
    cancel?: { label: string; onClick: () => void };
  };
}[] = [];
const toastErrorMock = mock();
const toastSuccessMock = mock(
  (
    message: string,
    options?: {
      action?: { label: string; onClick: () => void };
      cancel?: { label: string; onClick: () => void };
    }
  ) => {
    toastSuccessCalls.push({ message, options });
  }
);

mock.module("sonner", () => ({
  toast: {
    success: toastSuccessMock,
    error: toastErrorMock,
    dismiss: mock(),
  },
}));

const TRACKS: TrackSummary[] = [
  {
    id: 1,
    title: "Want You Gone",
    artists: ["Alex"],
  } as unknown as TrackSummary,
  { id: 2, title: "Midnight Drive", artists: [] } as unknown as TrackSummary,
];

const getTrackSummariesMock = mock(async () => TRACKS);
const getTrackSessionsMock = mock(async () => []);

mock.module("@/lib/client-api", () => ({
  ...clientApi,
  clientGetTrackSummaries: getTrackSummariesMock,
  clientGetTrackSessions: getTrackSessionsMock,
}));

const { UnassignedSetsList } = await import("./UnassignedSetsList");

const ITEM: UnassignedSetItem = {
  id: 50,
  name: "want_you_gone_v3.als",
  daw: "ableton",
  dawName: "Ableton Live",
  saveCount: 4,
  lastSaveAt: "2026-09-14T10:00:00.000Z",
  localFileUpdatedAt: "2026-09-14T10:00:00.000Z",
  updatedAt: "2026-09-14T10:00:00.000Z",
  rootNote: "C#",
  scale: "Minor",
  tempo: "128",
} as unknown as UnassignedSetItem;

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <PoliciesProvider policies={DEFAULT_POLICIES}>
      <TooltipProvider>{children}</TooltipProvider>
    </PoliciesProvider>
  );
}

afterEach(() => {
  cleanup();
  toastSuccessCalls.length = 0;
  postCalls.length = 0;
  patchCalls.length = 0;
  deleteCalls.length = 0;
  nextUnassignTrackRemoved = true;
  assignPending = false;
  assignError = null;
  patchError = null;
  holdAssign = null;
  browserPostMock.mockClear();
  browserPatchMock.mockClear();
  browserDeleteMock.mockClear();
  getTrackSummariesMock.mockClear();
  getTrackSessionsMock.mockClear();
  toastSuccessMock.mockClear();
  toastErrorMock.mockClear();
  routerPush.mockClear();
  routerRefresh.mockClear();
});

describe("UnassignedSetsList", () => {
  it("leads View all to the unassigned sets alone", () => {
    render(<UnassignedSetsList projectId={5} sessions={[ITEM]} total={9} />, {
      wrapper: Wrapper,
    });
    expect(
      screen.getByRole("link", { name: "View all" }).getAttribute("href")
    ).toBe("/project/5/session/all?unassigned=true");
  });

  it("links to an existing track via one atomic assign without fetching track sessions or computing main, and unassigns with {} on Undo", async () => {
    const trackSessionsInvalidated = mock();
    const unsubscribe = onInvalidated(
      "track-sessions",
      trackSessionsInvalidated
    );

    try {
      render(<UnassignedSetsList projectId={5} sessions={[ITEM]} total={1} />, {
        wrapper: Wrapper,
      });

      fireEvent.click(screen.getByRole("button", { name: "Link to track" }));

      await waitFor(() => {
        expect(screen.getByText(/Suggested match/)).toBeTruthy();
      });

      const items = screen.getAllByRole("option");
      expect(items[0]!.textContent).toContain("Want You Gone");

      await act(async () => {
        fireEvent.click(items[0]!);
      });

      await waitFor(() => {
        expect(postCalls).toHaveLength(1);
      });
      expect(getTrackSessionsMock).not.toHaveBeenCalled();
      expect(patchCalls).toHaveLength(0);
      expect(deleteCalls).toHaveLength(0);
      expect(postCalls[0]).toEqual({
        path: "/api/sessions/{id}/assign",
        init: {
          params: { path: { id: "50" } },
          body: { trackId: 1 },
        },
      });
      expect(routerRefresh).toHaveBeenCalledTimes(1);
      expect(trackSessionsInvalidated).toHaveBeenCalledTimes(1);

      const toastCall = toastSuccessCalls.at(-1)!;
      expect(toastCall.message).toContain("Want You Gone");
      await act(async () => {
        toastCall.options!.action!.onClick();
      });

      await waitFor(() => {
        expect(postCalls).toHaveLength(2);
      });
      expect(patchCalls).toHaveLength(0);
      expect(postCalls[1]).toEqual({
        path: "/api/sessions/{id}/unassign",
        init: {
          params: { path: { id: "50" } },
          body: {},
        },
      });
      expect(routerRefresh).toHaveBeenCalledTimes(2);
      expect(trackSessionsInvalidated).toHaveBeenCalledTimes(2);
      expect(toastSuccessCalls.at(-1)!.message).toContain(
        'Unlinked "want_you_gone_v3.als"'
      );
    } finally {
      unsubscribe();
    }
  });

  it("creates a track via one atomic assign request and reverts it via unassign with revertCreatedTrackId when untouched", async () => {
    render(<UnassignedSetsList projectId={5} sessions={[ITEM]} total={1} />, {
      wrapper: Wrapper,
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "New track" }));
    });

    await waitFor(() => {
      expect(postCalls).toHaveLength(1);
    });
    expect(patchCalls).toHaveLength(0);
    expect(deleteCalls).toHaveLength(0);
    expect(postCalls[0]).toEqual({
      path: "/api/sessions/{id}/assign",
      init: {
        params: { path: { id: "50" } },
        body: { createTrack: { title: "want you gone" } },
      },
    });
    expect(routerRefresh).toHaveBeenCalledTimes(1);

    const toastCall = toastSuccessCalls.at(-1)!;
    expect(toastCall.message).toContain("want you gone");
    await act(async () => {
      toastCall.options!.cancel!.onClick();
    });

    await waitFor(() => {
      expect(postCalls).toHaveLength(2);
    });
    expect(patchCalls).toHaveLength(0);
    expect(deleteCalls).toHaveLength(0);
    expect(postCalls[1]).toEqual({
      path: "/api/sessions/{id}/unassign",
      init: {
        params: { path: { id: "50" } },
        body: { revertCreatedTrackId: 99 },
      },
    });
    expect(routerRefresh).toHaveBeenCalledTimes(2);
    expect(toastSuccessCalls.at(-1)!.message).toBe('Reverted "want you gone"');
  });

  it("informs the user when Undo unlinks the set but keeps the created track because it has changes", async () => {
    nextUnassignTrackRemoved = false;

    render(<UnassignedSetsList projectId={5} sessions={[ITEM]} total={1} />, {
      wrapper: Wrapper,
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "New track" }));
    });

    await waitFor(() => {
      expect(postCalls).toHaveLength(1);
    });

    const toastCall = toastSuccessCalls.at(-1)!;
    await act(async () => {
      toastCall.options!.cancel!.onClick();
    });

    await waitFor(() => {
      expect(postCalls).toHaveLength(2);
    });
    expect(postCalls[1]).toEqual({
      path: "/api/sessions/{id}/unassign",
      init: {
        params: { path: { id: "50" } },
        body: { revertCreatedTrackId: 99 },
      },
    });
    expect(routerRefresh).toHaveBeenCalledTimes(2);
    const undoToast = toastSuccessCalls.at(-1)!.message;
    expect(undoToast).toContain('Unlinked "want_you_gone_v3.als"');
    expect(undoToast).toContain('kept "want you gone"');
    expect(undoToast).not.toContain("Reverted");
  });

  it("hides acted-on rows and decrements the section count immediately while in flight, and restores on server error", async () => {
    assignPending = true;
    const secondItem: UnassignedSetItem = {
      ...ITEM,
      id: 51,
      name: "midnight_drive_v1.als",
    };

    render(
      <UnassignedSetsList
        projectId={5}
        sessions={[ITEM, secondItem]}
        total={2}
      />,
      { wrapper: Wrapper }
    );

    expect(screen.getByText("2")).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "New track" })[0]!);
    });

    // Row disappears and SectionHead count decrements before assignSession settles.
    expect(screen.queryByText("want_you_gone_v3.als")).toBeNull();
    expect(screen.getByText("midnight_drive_v1.als")).toBeTruthy();
    expect(screen.getByText("1")).toBeTruthy();

    assignError = "Server rejected assign";
    await act(async () => {
      holdAssign?.();
    });

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith("Server rejected assign");
    });
    // Failed mutation restores the row and count.
    expect(screen.getByText("want_you_gone_v3.als")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
    expect(routerRefresh).not.toHaveBeenCalled();
  });

  it("hides an ignored row immediately and restores it with an error toast when patch fails", async () => {
    patchError = "Dismiss failed";
    render(<UnassignedSetsList projectId={5} sessions={[ITEM]} total={1} />, {
      wrapper: Wrapper,
    });

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Ignore want_you_gone_v3.als" })
      );
    });

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith("Dismiss failed");
    });
    expect(screen.getByText("want_you_gone_v3.als")).toBeTruthy();
    expect(routerRefresh).not.toHaveBeenCalled();
  });

  it("ignores a set via inboxDismissedAt and restores it on Undo", async () => {
    render(<UnassignedSetsList projectId={5} sessions={[ITEM]} total={1} />, {
      wrapper: Wrapper,
    });

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Ignore want_you_gone_v3.als" })
      );
    });

    await waitFor(() => {
      expect(patchCalls).toHaveLength(1);
    });
    expect(patchCalls[0]!.path).toBe("/api/sessions/{id}");
    const patchBody = patchCalls[0]!.init!.body as {
      inboxDismissedAt: string;
    };
    expect(typeof patchBody.inboxDismissedAt).toBe("string");
    expect(Number.isNaN(Date.parse(patchBody.inboxDismissedAt))).toBe(false);
    expect(routerRefresh).toHaveBeenCalledTimes(1);

    const toastCall = toastSuccessCalls.at(-1)!;
    await act(async () => {
      toastCall.options!.action!.onClick();
    });

    await waitFor(() => {
      expect(patchCalls).toHaveLength(2);
    });
    expect(patchCalls[1]!.init!.body).toEqual({
      inboxDismissedAt: null,
    });
    expect(routerRefresh).toHaveBeenCalledTimes(2);
  });

  it("toasts a rejected link, create or ignore and brings the row back", async () => {
    render(<UnassignedSetsList projectId={5} sessions={[ITEM]} total={1} />, {
      wrapper: Wrapper,
    });
    const offline = async () => {
      throw new Error("Network offline");
    };
    const expectRowRestored = (times: number) => {
      expect(toastErrorMock).toHaveBeenCalledTimes(times);
      expect(toastErrorMock).toHaveBeenLastCalledWith(
        'Failed to update "want_you_gone_v3.als"'
      );
      expect(screen.getByText("want_you_gone_v3.als")).toBeTruthy();
    };

    browserPostMock.mockImplementationOnce(offline);
    fireEvent.click(screen.getByRole("button", { name: "Link to track" }));
    const [track] = await screen.findAllByRole("option");
    await act(async () => {
      fireEvent.click(track!);
    });
    expectRowRestored(1);

    browserPostMock.mockImplementationOnce(offline);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "New track" }));
    });
    expectRowRestored(2);

    browserPatchMock.mockImplementationOnce(offline);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Ignore/ }));
    });
    expectRowRestored(3);
  });

  it("toasts a rejected Undo of a created track", async () => {
    render(<UnassignedSetsList projectId={5} sessions={[ITEM]} total={1} />, {
      wrapper: Wrapper,
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "New track" }));
    });

    browserPostMock.mockImplementationOnce(async () => {
      throw new Error("Network offline");
    });
    await act(async () => {
      toastSuccessCalls.at(-1)!.options!.cancel!.onClick();
    });
    expect(toastErrorMock).toHaveBeenCalledWith("Failed to undo");
    expect(screen.getByText("want_you_gone_v3.als")).toBeTruthy();
  });
});
