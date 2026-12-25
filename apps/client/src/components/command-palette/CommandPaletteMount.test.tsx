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
import type { PaletteRecents } from "@/components/command-palette/local-search";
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

const TRACK_7 = {
  id: 700,
  title: "Track 7",
  artists: ["Klara"],
  collectionTitle: null,
  bpm: "120",
  key: "C Minor",
  statusId: null,
  archivedAt: null,
  artwork: null,
};

const note = (id: number, title: string) => ({
  id,
  title,
  preview: "Salt air",
  pinned: false,
  updatedAt: "2026-01-01T00:00:00Z",
  track: null,
});

/** Answers `paths` from here on, and everything else as before. */
function overrideApi(paths: Record<string, () => Promise<unknown>>) {
  const answer = browserApiGet.getMockImplementation()!;
  browserApiGet.mockImplementation((path: string, opts?: unknown) =>
    paths[path] ? paths[path]() : answer(path, opts)
  );
}

function renderMount() {
  return render(
    <PoliciesProvider policies={DEFAULT_POLICIES}>
      <CommandPaletteProvider>
        <TriggerControls />
        <CommandPaletteMount currentProjectId={7} />
      </CommandPaletteProvider>
    </PoliciesProvider>
  );
}

const openPalette = () =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Open palette" }));
  });

const paletteRecents = () =>
  lastPaletteProps?.recents as PaletteRecents | undefined;
const noteTitles = () => paletteRecents()?.notes?.map((item) => item.title);
const trackTitles = () =>
  paletteRecents()?.indexTracks?.map((item) => item.title);

beforeEach(() => {
  browserApiGet.mockReset();
  installDefaultApiResponses();
  lastPaletteProps = null;
  routeState.pathname = "/project/7";
  routeState.current = { projectId: 7, route: { kind: "project" } };
});

afterEach(cleanup);

describe("CommandPaletteMount", () => {
  it("makes zero API requests on initial mount while closed and loads on open", async () => {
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
  });

  it("shows the last results at once on reopening, then what changed since", async () => {
    renderMount();
    await openPalette();
    expect(noteTitles()).toEqual(["Chorus Idea"]);
    expect(trackTitles()).toEqual(["Track 7"]);
    fireEvent.click(screen.getByRole("button", { name: "Close palette" }));

    // A note is written and the track renamed while the palette is closed.
    let respond!: () => void;
    const held = new Promise<void>((resolve) => {
      respond = resolve;
    });
    overrideApi({
      "/api/notes": async () => {
        await held;
        return okResponse([note(101, "Bridge Idea"), note(100, "Chorus Idea")]);
      },
      "/api/projects/{id}/tracks/summary": async () =>
        okResponse([{ ...TRACK_7, title: "Low Tide" }]),
    });
    await openPalette();
    expect(noteTitles()).toEqual(["Chorus Idea"]);

    await act(async () => respond());
    expect(noteTitles()).toEqual(["Bridge Idea", "Chorus Idea"]);
    expect(trackTitles()).toEqual(["Low Tide"]);
  });

  it("keeps the last results of a read that fails on reopening, and drops those of one refused", async () => {
    renderMount();
    await openPalette();
    fireEvent.click(screen.getByRole("button", { name: "Close palette" }));

    const failed = (status: number) => async () => ({
      error: { message: "boom" },
      response: new Response(null, { status }),
    });
    overrideApi({
      "/api/notes": failed(500),
      "/api/projects/{id}/tracks/summary": failed(403),
    });
    await openPalette();
    expect(noteTitles()).toEqual(["Chorus Idea"]);
    expect(trackTitles()).toEqual([]);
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

    // A project that is already warm is not read again on focus.
    fireEvent.blur(screen.getByRole("button", { name: "Open palette" }));
    await act(async () => {
      fireEvent.focus(screen.getByRole("button", { name: "Open palette" }));
    });
    expect(browserApiGet).toHaveBeenCalledTimes(9);

    // The warmed results are there in the render that opens the palette.
    fireEvent.click(screen.getByRole("button", { name: "Open palette" }));
    expect(trackTitles()).toEqual(["Track 7"]);
    await act(async () => {});
  });

  it("joins the reads a focus started when the palette opens before they land", async () => {
    renderMount();
    await act(async () => {
      const trigger = screen.getByRole("button", { name: "Open palette" });
      fireEvent.focus(trigger);
      fireEvent.click(trigger);
    });
    expect(trackTitles()).toEqual(["Track 7"]);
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
