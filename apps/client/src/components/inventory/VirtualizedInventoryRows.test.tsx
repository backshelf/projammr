import {
  InventorySearchProvider,
  useInventorySearchInput,
} from "@/components/inventory/inventory-search-context";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type {
  PluginSession,
  PluginUsage,
  SampleSession,
  SampleUsage,
} from "@workspace/api/api";
import { CanvasRootProvider } from "@workspace/ui/components/layout/scroll-root";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { type ReactNode, useCallback, useRef } from "react";

let reducedMotionMock = false;
mock.module("@workspace/ui/lib/motion", () => ({
  useReducedMotion: () => reducedMotionMock,
}));

const { SampleRows } = await import("./SampleRows");
const { PluginRows } = await import("./PluginRows");

const samplesOf = (count: number): SampleUsage[] =>
  Array.from({ length: count }, (_, i) => ({
    path: `/Users/demo/Bank${i % 10}/Sample ${String(i).padStart(4, "0")}.wav`,
    kind: "project",
    sessions: 2,
    sessionIds: [1, 2],
    missing: false,
  }));

const pluginsOf = (count: number): PluginUsage[] =>
  Array.from({ length: count }, (_, i) => ({
    name: `Synth ${String(i).padStart(4, "0")}`,
    sessions: 2,
    tracks: 3,
    sessionIds: [1, 2],
    sessionTracks: [2, 1],
    origin: "plugin",
    host: "vst3",
    manufacturer: `Maker ${i % 10}`,
  }));

const SAMPLE_SESSIONS: SampleSession[] = [
  {
    id: 1,
    name: "Set Alpha",
    daw: "ableton",
    dawName: "Ableton Live",
    updatedAt: "2026-09-01T00:00:00.000Z",
    trackId: 3,
    trackTitle: "Track 1",
    status: "present",
  },
  {
    id: 2,
    name: "Set Beta",
    daw: "ableton",
    dawName: "Ableton Live",
    updatedAt: "2026-09-01T00:00:00.000Z",
    trackId: 4,
    trackTitle: "Track 2",
    status: "present",
  },
];

const PLUGIN_SESSIONS: PluginSession[] = [
  {
    id: 1,
    name: "Set Alpha",
    daw: "ableton",
    updatedAt: "2026-09-01T00:00:00.000Z",
    trackId: 3,
    trackTitle: "Track 1",
    onTracks: ["Pad", "Lead"],
  },
];

function SearchInput() {
  const { search, setSearch } = useInventorySearchInput();
  return (
    <input
      aria-label="Filter inventory"
      value={search}
      onChange={(e) => setSearch(e.target.value)}
    />
  );
}

describe("VirtualizedInventoryRows", () => {
  const ROW_HEIGHT = 57;
  const EXPANDED_HEIGHT = 180;
  const SCROLL_MARGIN = 64;
  let restoreOffsetHeight: () => void;
  let restoreRect: () => void;

  beforeAll(() => {
    const proto = HTMLDivElement.prototype;
    const originalOffset = Object.getOwnPropertyDescriptor(
      proto,
      "offsetHeight"
    );
    Object.defineProperty(proto, "offsetHeight", {
      configurable: true,
      get(this: HTMLDivElement) {
        if (this.hasAttribute("data-index")) {
          // Expanded wrappers carry an aria-current="true" row plus session links.
          return this.querySelector('[aria-current="true"]')
            ? EXPANDED_HEIGHT
            : ROW_HEIGHT;
        }
        return ROW_HEIGHT;
      },
    });
    restoreOffsetHeight = () => {
      if (originalOffset) {
        Object.defineProperty(proto, "offsetHeight", originalOffset);
      }
    };

    const rectProto = Element.prototype;
    const originalRect = rectProto.getBoundingClientRect;
    rectProto.getBoundingClientRect = function (this: Element) {
      const height = this.hasAttribute("data-index")
        ? this.querySelector('[aria-current="true"]')
          ? EXPANDED_HEIGHT
          : ROW_HEIGHT
        : ROW_HEIGHT;
      return {
        top: SCROLL_MARGIN,
        left: 0,
        right: 0,
        bottom: SCROLL_MARGIN + height,
        width: 0,
        height,
        x: 0,
        y: SCROLL_MARGIN,
        toJSON: () => {},
      } as DOMRect;
    };
    restoreRect = () => {
      rectProto.getBoundingClientRect = originalRect;
    };
  });

  afterAll(() => {
    restoreOffsetHeight();
    restoreRect();
  });

  afterEach(() => {
    reducedMotionMock = false;
  });

  function VirtualCanvas({
    height,
    scrollToSpy,
    children,
  }: {
    height: number;
    scrollToSpy?: ReturnType<typeof mock>;
    children: ReactNode;
  }): ReactNode {
    const containerRef = useRef<HTMLDivElement>(null);
    const setRef = useCallback(
      (node: HTMLDivElement | null) => {
        containerRef.current = node;
        if (!node) return;
        Object.defineProperty(node, "offsetHeight", {
          configurable: true,
          value: height,
        });
        Object.defineProperty(node, "clientHeight", {
          configurable: true,
          value: height,
        });
        Object.defineProperty(node, "scrollHeight", {
          configurable: true,
          value: 100_000,
        });
        Object.defineProperty(node, "getBoundingClientRect", {
          configurable: true,
          value: () => ({
            top: 0,
            left: 0,
            right: 0,
            bottom: height,
            width: 0,
            height,
            x: 0,
            y: 0,
            toJSON: () => {},
          }),
        });
        if (scrollToSpy) {
          Object.defineProperty(node, "scrollTo", {
            configurable: true,
            value: scrollToSpy,
          });
        }
      },
      [height, scrollToSpy]
    );
    return (
      <CanvasRootProvider containerRef={containerRef}>
        <div ref={setRef}>{children}</div>
      </CanvasRootProvider>
    );
  }

  test("mounts only visible rows plus overscan for 1,000 samples and filters via precomputed search text", async () => {
    const samples = samplesOf(1000);
    const { container } = render(
      <VirtualCanvas height={320}>
        <InventorySearchProvider>
          <SearchInput />
          <SampleRows
            projectId={7}
            samples={samples}
            view={{ show: "all", library: false, stock: false }}
            emptyLine="None"
          />
        </InventorySearchProvider>
      </VirtualCanvas>
    );
    await act(async () => {});

    const mounted = container.querySelectorAll("[data-index]");
    expect(mounted.length).toBeGreaterThan(0);
    expect(mounted.length).toBeLessThan(40);

    // First row sits flush with the list (scrollMargin subtracted out).
    const first = container.querySelector(
      '[data-index="0"]'
    ) as HTMLElement | null;
    expect(first?.style.transform).toBe("translateY(0px)");

    // Search narrows down to exact match without mounting all 1,000 rows.
    fireEvent.change(screen.getByLabelText("Filter inventory"), {
      target: { value: "0512" },
    });
    await act(async () => {});
    expect(container.querySelectorAll("[data-index]")).toHaveLength(1);
    expect(screen.getByText("Sample 0512.wav")).not.toBeNull();
  });

  test("mounts only visible rows plus overscan for 1,000 plugins and filters by manufacturer", async () => {
    const plugins = pluginsOf(1000);
    const { container } = render(
      <VirtualCanvas height={320}>
        <InventorySearchProvider>
          <SearchInput />
          <PluginRows projectId={7} plugins={plugins} emptyLine="None" />
        </InventorySearchProvider>
      </VirtualCanvas>
    );
    await act(async () => {});

    const mounted = container.querySelectorAll("[data-index]");
    expect(mounted.length).toBeGreaterThan(0);
    expect(mounted.length).toBeLessThan(40);

    fireEvent.change(screen.getByLabelText("Filter inventory"), {
      target: { value: "maker 7" },
    });
    await act(async () => {});
    const filteredMounted = container.querySelectorAll("[data-index]");
    expect(filteredMounted.length).toBeGreaterThan(0);
    expect(filteredMounted.length).toBeLessThan(40);
  });

  test("falls back to unwindowed rendering when rendered without ScrollRoot", () => {
    const samples = samplesOf(25);
    const { container } = render(
      <InventorySearchProvider>
        <SampleRows
          projectId={7}
          samples={samples}
          view={{ show: "all", library: false, stock: false }}
          emptyLine="None"
        />
      </InventorySearchProvider>
    );

    expect(container.querySelectorAll("[data-index]")).toHaveLength(0);
    expect(screen.getAllByRole("link")).toHaveLength(25);
  });

  test("scrolls the virtualiser to an off-screen expanded row and respects reduced motion", async () => {
    const samples = samplesOf(1000);
    const scrollTo = mock();
    const revealCalls = () =>
      scrollTo.mock.calls
        .map((call) => call[0] as { top: number; behavior?: string })
        .filter((arg) => arg.behavior !== undefined);

    const { rerender } = render(
      <VirtualCanvas height={320} scrollToSpy={scrollTo}>
        <InventorySearchProvider>
          <SampleRows
            projectId={7}
            samples={samples}
            view={{ show: "all", library: false, stock: false }}
            emptyLine="None"
            expanded={{ path: samples[500]!.path, sessions: SAMPLE_SESSIONS }}
          />
        </InventorySearchProvider>
      </VirtualCanvas>
    );
    await act(async () => {});

    const firstCalls = revealCalls();
    expect(firstCalls).toHaveLength(1);
    expect(firstCalls[0]!.top).toBeGreaterThan(1000);
    expect(firstCalls[0]!.behavior).toBe("smooth");

    // With reduced motion enabled, scrolling to another off-screen row avoids smooth animation.
    scrollTo.mockClear();
    reducedMotionMock = true;
    rerender(
      <VirtualCanvas height={320} scrollToSpy={scrollTo}>
        <InventorySearchProvider>
          <SampleRows
            projectId={7}
            samples={samples}
            view={{ show: "all", library: false, stock: false }}
            emptyLine="None"
            expanded={{ path: samples[750]!.path, sessions: SAMPLE_SESSIONS }}
          />
        </InventorySearchProvider>
      </VirtualCanvas>
    );
    await act(async () => {});

    const secondCalls = scrollTo.mock.calls.map(
      (call) => call[0] as { top: number; behavior?: string }
    );
    expect(secondCalls).toHaveLength(1);
    expect(secondCalls[0]!.top).toBeGreaterThan(firstCalls[0]!.top);
    expect(secondCalls[0]!.behavior).not.toBe("smooth");
  });

  test("does not scroll when the expanded row is already visible in the viewport", async () => {
    const plugins = pluginsOf(100);
    const scrollTo = mock();

    const { rerender } = render(
      <VirtualCanvas height={320} scrollToSpy={scrollTo}>
        <InventorySearchProvider>
          <PluginRows projectId={7} plugins={plugins} emptyLine="None" />
        </InventorySearchProvider>
      </VirtualCanvas>
    );
    await act(async () => {});
    scrollTo.mockClear();

    rerender(
      <VirtualCanvas height={320} scrollToSpy={scrollTo}>
        <InventorySearchProvider>
          <PluginRows
            projectId={7}
            plugins={plugins}
            emptyLine="None"
            expanded={{ device: plugins[0]!.name, sessions: PLUGIN_SESSIONS }}
          />
        </InventorySearchProvider>
      </VirtualCanvas>
    );
    await act(async () => {});

    // Row 0's rect is [64, 244], fully inside viewport [0, 320], so nothing scrolls.
    expect(scrollTo).not.toHaveBeenCalled();
  });

  test("measures expanded row height so the following row shifts down without overlap", async () => {
    const samples = samplesOf(30);
    const { container } = render(
      <VirtualCanvas height={320}>
        <InventorySearchProvider>
          <SampleRows
            projectId={7}
            samples={samples}
            view={{ show: "all", library: false, stock: false }}
            emptyLine="None"
            expanded={{ path: samples[0]!.path, sessions: SAMPLE_SESSIONS }}
          />
        </InventorySearchProvider>
      </VirtualCanvas>
    );
    await act(async () => {});

    const row1 = container.querySelector(
      '[data-index="1"]'
    ) as HTMLElement | null;
    expect(row1?.style.transform).toBe(`translateY(${EXPANDED_HEIGHT}px)`);
  });
});
