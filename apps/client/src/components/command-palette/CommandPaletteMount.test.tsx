import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { ReactNode } from "react";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";

const browserApiGet = mock();
mock.module("@/lib/browser-api", () => ({
  browserApi: { GET: browserApiGet },
}));

const routeState: {
  pathname: string;
  current: { projectId: number; route: { kind: "project" } } | null;
} = {
  pathname: "/project/7",
  current: { projectId: 7, route: { kind: "project" } },
};

mock.module("@/hooks/use-current-route", () => ({
  useCurrentRoute: () => routeState.current,
}));

mock.module("next/navigation", () => ({
  usePathname: () => routeState.pathname,
}));

let lastPaletteProps: {
  recents?: unknown;
  settings?: readonly unknown[];
} | null = null;

mock.module("@/components/command-palette/CommandPalette", () => ({
  CommandPalette: (props: {
    recents?: unknown;
    settings?: readonly unknown[];
  }) => {
    lastPaletteProps = props;
    return <div data-testid="mock-palette">Palette mounted</div>;
  },
}));

mock.module("next/dynamic", () => ({
  default: (loader: () => Promise<unknown>) => {
    let Comp: ((props: Record<string, unknown>) => ReactNode) | null = null;
    void loader().then((loaded) => {
      Comp = loaded as (props: Record<string, unknown>) => ReactNode;
    });
    return function DynamicStub(props: Record<string, unknown>) {
      return Comp ? Comp(props) : null;
    };
  },
}));

const { PoliciesProvider } = await import("@/lib/policies/provider");
const { CommandPaletteProvider, useCommandPalette } =
  await import("@/components/command-palette/command-palette-context");
const { clearPaletteDataCache } =
  await import("@/components/command-palette/palette-data");
const { CommandPaletteMount } =
  await import("@/components/command-palette/CommandPaletteMount");

function okResponse<T>(data: T) {
  return { data, response: new Response(null, { status: 200 }) };
}

function installDefaultApiResponses() {
  browserApiGet.mockImplementation(
    async (path: string, opts?: { params?: { path?: { id?: string } } }) => {
      const id = Number(opts?.params?.path?.id ?? 0);
      switch (path) {
        case "/api/me/projects":
          return okResponse([
            {
              id: 7,
              name: "Harbor",
              trackCount: 2,
              image: null,
              role: "editor",
            },
            {
              id: 9,
              name: "Dunes",
              trackCount: 1,
              image: null,
              role: "viewer",
            },
          ]);
        case "/api/me":
          return okResponse({ id: "u1", instanceRole: "member" });
        case "/api/notes":
          return okResponse([
            {
              id: 100,
              title: "Chorus Idea",
              preview: "Salt air",
              pinned: false,
              updatedAt: "2026-01-01T00:00:00Z",
              track: null,
            },
          ]);
        case "/api/projects/{id}":
          return okResponse({
            id,
            name: id === 7 ? "Harbor" : "Dunes",
            role: id === 7 ? "editor" : "viewer",
            artwork: null,
          });
        case "/api/projects/{id}/collections/summary":
          return okResponse([
            {
              id: id * 10,
              title: `Collection ${id}`,
              trackCount: 1,
              releaseDate: null,
              statusId: null,
              artwork: null,
            },
          ]);
        case "/api/projects/{id}/tracks/summary":
          return okResponse([
            {
              id: id * 100,
              title: `Track ${id}`,
              artists: ["Klara"],
              collectionTitle: null,
              bpm: "120",
              key: "C Minor",
              statusId: null,
              archivedAt: null,
              artwork: null,
            },
          ]);
        case "/api/projects/{id}/sessions/summary":
          return okResponse([]);
        case "/api/projects/{id}/statuses":
          return okResponse([]);
        case "/api/projects/{id}/repos":
          return okResponse([]);
        default:
          return {
            error: { message: "unexpected" },
            response: new Response(null, { status: 404 }),
          };
      }
    }
  );
}

function TriggerControls() {
  const { open, setOpen, preload } = useCommandPalette();
  return (
    <div>
      <button
        type="button"
        onFocus={() => preload()}
        onClick={() => setOpen(true)}
      >
        Open palette
      </button>
      <button type="button" onClick={() => setOpen(false)}>
        Close palette
      </button>
      <span data-testid="palette-open">{open ? "open" : "closed"}</span>
    </div>
  );
}

beforeEach(() => {
  clearPaletteDataCache();
  browserApiGet.mockReset();
  installDefaultApiResponses();
  lastPaletteProps = null;
  routeState.pathname = "/project/7";
  routeState.current = { projectId: 7, route: { kind: "project" } };
});

afterEach(cleanup);

describe("CommandPaletteMount", () => {
  it("makes zero API requests on initial mount while closed and loads once on open", async () => {
    render(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <CommandPaletteProvider>
          <TriggerControls />
          <CommandPaletteMount currentProjectId={7} />
        </CommandPaletteProvider>
      </PoliciesProvider>
    );

    expect(browserApiGet).not.toHaveBeenCalled();
    expect(screen.queryByTestId("mock-palette")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open palette" }));

    await waitFor(() => {
      expect(screen.getByTestId("mock-palette")).toBeTruthy();
      expect(
        (lastPaletteProps?.recents as { projectId?: number } | undefined)
          ?.projectId
      ).toBe(7);
    });

    const firstOpenCalls = browserApiGet.mock.calls.length;
    expect(firstOpenCalls).toBe(9);
    // Ensure duplicate `allTracks` is absent from the palette payload.
    expect("allTracks" in (lastPaletteProps?.recents as object)).toBe(false);

    // Closing and reopening in the same project resolves from client cache with zero extra calls.
    fireEvent.click(screen.getByRole("button", { name: "Close palette" }));
    fireEvent.click(screen.getByRole("button", { name: "Open palette" }));

    await act(async () => {
      await Promise.resolve();
    });
    expect(browserApiGet.mock.calls.length).toBe(firstOpenCalls);
  });

  it("preloads summaries when a palette trigger receives focus without mounting the dialog", async () => {
    render(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <CommandPaletteProvider>
          <TriggerControls />
          <CommandPaletteMount currentProjectId={7} />
        </CommandPaletteProvider>
      </PoliciesProvider>
    );

    fireEvent.focus(screen.getByRole("button", { name: "Open palette" }));

    await waitFor(() => {
      expect(browserApiGet).toHaveBeenCalledTimes(9);
    });
    expect(screen.queryByTestId("mock-palette")).toBeNull();

    // Opening immediately after focus reuses the cached payload with zero new requests.
    fireEvent.click(screen.getByRole("button", { name: "Open palette" }));
    await waitFor(() => {
      expect(screen.getByTestId("mock-palette")).toBeTruthy();
      expect(
        (lastPaletteProps?.recents as { projectId?: number } | undefined)
          ?.projectId
      ).toBe(7);
    });
    expect(browserApiGet).toHaveBeenCalledTimes(9);
  });

  it("handles API errors gracefully without crashing", async () => {
    browserApiGet.mockImplementation(async () => ({
      error: { message: "boom" },
      response: new Response(null, { status: 500 }),
    }));

    render(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <CommandPaletteProvider>
          <TriggerControls />
          <CommandPaletteMount currentProjectId={7} />
        </CommandPaletteProvider>
      </PoliciesProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Open palette" }));

    await waitFor(() => {
      expect(screen.getByTestId("mock-palette")).toBeTruthy();
      expect(browserApiGet).toHaveBeenCalledTimes(9);
    });
  });
});
