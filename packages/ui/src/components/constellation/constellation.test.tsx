import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { stubGlobal } from "@workspace/test/globals";
import type { ConstellationData } from "@workspace/ui/lib/constellation";
import { useEffect, type Ref } from "react";

stubGlobal("WebGLRenderingContext", { FLOAT: 0x1406 });
stubGlobal("WebGL2RenderingContext", { FLOAT: 0x1406 });
HTMLCanvasElement.prototype.getContext = function (kind: string) {
  if (kind !== "2d") return {};
  return {
    fillStyle: "",
    clearRect() {},
    fillRect() {},
    getImageData: () => ({ data: [0, 0, 0, 255] }),
  };
} as unknown as HTMLCanvasElement["getContext"];

let reducedMotion = false;
let popoverExitCompletions = 0;
const motion = await import("@workspace/ui/lib/motion");
const RealAnimatePresence = motion.AnimatePresence;
mock.module("@workspace/ui/lib/motion", () => ({
  ...motion,
  useReducedMotion: () => reducedMotion,
  AnimatePresence: ({
    onExitComplete,
    ...rest
  }: Parameters<typeof RealAnimatePresence>[0]) => (
    <RealAnimatePresence
      {...rest}
      onExitComplete={
        onExitComplete
          ? () => {
              popoverExitCompletions += 1;
              onExitComplete();
            }
          : undefined
      }
    />
  ),
}));

type Handler = (payload: unknown) => void;

class FakeSigma {
  handlers = new Map<string, Set<Handler>>();
  settings: Record<string, unknown> = {};
  refreshCalls: unknown[] = [];
  canvas = document.createElement("canvas");
  mouse = { isMouseDown: false };
  camera = {
    handlers: new Map<string, Set<Handler>>(),
    state: { x: 0.5, y: 0.5, ratio: 1, angle: 0 },
    on(event: string, handler: Handler) {
      const set = this.handlers.get(event) ?? new Set();
      set.add(handler);
      this.handlers.set(event, set);
    },
    off(event: string, handler: Handler) {
      this.handlers.get(event)?.delete(handler);
    },
    emit(event: string) {
      for (const handler of this.handlers.get(event) ?? []) handler({});
    },
    getState() {
      return this.state;
    },
    animate: mock(() => Promise.resolve()),
    animatedZoom: mock(() => Promise.resolve()),
    animatedUnzoom: mock(() => Promise.resolve()),
    animatedReset: mock(() => Promise.resolve()),
  };

  on(event: string, handler: Handler) {
    const set = this.handlers.get(event) ?? new Set();
    set.add(handler);
    this.handlers.set(event, set);
  }
  off(event: string, handler: Handler) {
    this.handlers.get(event)?.delete(handler);
  }
  emit(event: string, payload: unknown = {}) {
    act(() => {
      for (const handler of this.handlers.get(event) ?? []) handler(payload);
    });
  }
  setSettings(settings: Record<string, unknown>) {
    Object.assign(this.settings, settings);
  }
  refresh(options?: unknown) {
    this.refreshCalls.push(options);
  }
  getCamera() {
    return this.camera;
  }
  getMouseCaptor() {
    return this.mouse;
  }
  getCanvases() {
    return { edges: this.canvas };
  }
  getNodeDisplayData(key: string) {
    return { x: Number(key) / 10, y: 0.5, size: 3 };
  }
  framedGraphToViewport(point: { x: number; y: number }) {
    return { x: point.x * 1000, y: point.y * 1000 };
  }
  scaleSize(size: number) {
    return size;
  }
  node(key: string) {
    const reducer = this.settings.nodeReducer as (
      key: string,
      data: object
    ) => Record<string, unknown>;
    return reducer(key, { label: `label ${key}` });
  }
  edge(key: string) {
    const reducer = this.settings.edgeReducer as (
      key: string,
      data: object
    ) => Record<string, unknown>;
    return reducer(key, {});
  }
}

let sigma = new FakeSigma();
const containerProps: {
  graph?: unknown;
  settings?: Record<string, unknown>;
}[] = [];

function FakeContainer({
  ref,
  graph,
  settings,
}: {
  ref: Ref<FakeSigma | null>;
  graph: unknown;
  settings?: Record<string, unknown>;
}) {
  containerProps.push({ graph, settings });
  useEffect(() => {
    if (typeof ref === "function") ref(sigma);
  }, [ref, graph]);
  return <div className="sigma-container" />;
}

mock.module("@react-sigma/core", () => ({ SigmaContainer: FakeContainer }));

const { Constellation } = await import("./constellation");
const { MotionProvider } = await import("../motion-provider");

const DATA: ConstellationData = {
  nodes: [
    {
      id: "set:1",
      label: "Invented Set A",
      meta: "Harbour Lights",
      count: "2 devices",
      shape: "circle",
      x: 0,
      y: 0,
      size: 2.5,
      link: { label: "Open set", href: "/project/7/session/1" },
    },
    {
      id: "set:2",
      label: "Invented Set B",
      count: "1 device",
      shape: "circle",
      x: 10,
      y: 0,
      size: 2.5,
    },
    {
      id: "item:verb",
      label: "Glasshall Verb",
      meta: "Nimbus Audio · VST3",
      count: "in 2 sets",
      shape: "square",
      x: 5,
      y: 5,
      size: 4,
      link: { label: "Show row", href: "/project/7/plugins?device=Glasshall" },
    },
    {
      id: "item:comp",
      label: "Compressor",
      meta: "Built-in",
      count: "in 1 set",
      shape: "square",
      x: 0,
      y: 5,
      size: 3,
    },
  ],
  edges: [
    [0, 2, 0.6, 1],
    [1, 2, 0.6, 2],
    [0, 3, 1, 1],
  ],
  key: "web-1",
};

function renderWeb(highlight = "") {
  sigma = new FakeSigma();
  const result = render(
    <Constellation
      data={DATA}
      label="4 devices across 2 sets"
      highlight={highlight}
    />,
    { wrapper: MotionProvider }
  );
  return {
    ...result,
    canvas: result.getByRole("img", { name: "4 devices across 2 sets" }),
    search: (next: string) =>
      result.rerender(
        <Constellation
          data={DATA}
          label="4 devices across 2 sets"
          highlight={next}
        />
      ),
  };
}

const mouseOver = (node: string) =>
  sigma.emit("enterNode", {
    node,
    event: { original: new MouseEvent("mousemove") },
  });

const floatingNote = () =>
  document.body.querySelector<HTMLElement>("body > .fixed");
const popover = () =>
  document.body.querySelector<HTMLElement>('[data-slot="popover-content"]');

afterEach(() => {
  cleanup();
  reducedMotion = false;
  containerProps.length = 0;
});

describe("Constellation", () => {
  it("names every node of a small web at rest, and leaves a large one to the grid", () => {
    renderWeb();
    const named = () => {
      const { graph } = containerProps.at(-1)! as unknown as {
        graph: {
          mapNodes<T>(read: (key: string, data: object) => T): T[];
        };
      };
      return new Set(
        graph.mapNodes(
          (_, data) => (data as { forceLabel: boolean }).forceLabel
        )
      );
    };
    expect([...named()]).toEqual([true]);
    cleanup();

    const nodes = Array.from({ length: 60 }, (_, n) => ({
      ...DATA.nodes[0]!,
      id: `set-${n}`,
    }));
    render(
      <Constellation data={{ key: "large", nodes, edges: [] }} label="x" />
    );
    expect([...named()]).toEqual([false]);
  });

  it("controls camera via buttons, keyboard shortcuts, and respects reduced motion", () => {
    const { getByRole, canvas } = renderWeb();

    fireEvent.click(getByRole("button", { name: "Zoom in" }));
    fireEvent.click(getByRole("button", { name: "Zoom out" }));
    fireEvent.click(getByRole("button", { name: "Fit the web" }));
    fireEvent.keyDown(canvas, { key: "ArrowRight" });
    fireEvent.keyDown(canvas, { key: "+" });
    fireEvent.keyDown(canvas, { key: "-" });
    fireEvent.keyDown(canvas, { key: "0" });

    expect(sigma.camera.animatedZoom).toHaveBeenCalledTimes(2);
    expect(sigma.camera.animatedUnzoom).toHaveBeenCalledTimes(2);
    expect(sigma.camera.animatedReset).toHaveBeenCalledTimes(2);
    expect(sigma.camera.animate).toHaveBeenLastCalledWith(
      { x: 0.6, y: 0.5 },
      { duration: 120 }
    );

    cleanup();
    reducedMotion = true;
    const reduced = renderWeb();
    expect(sigma.settings.zoomDuration).toBe(0);
    fireEvent.keyDown(reduced.canvas, { key: "ArrowLeft" });
    expect(sigma.camera.animate).toHaveBeenLastCalledWith(
      { x: 0.4, y: 0.5 },
      { duration: 0 }
    );
  });

  it("highlights hovered node and neighbours with a glance note, drops on leave/camera move, and ignores touch or drag", async () => {
    renderWeb();

    sigma.emit("enterNode", {
      node: "0",
      event: { original: new TouchEvent("touchmove") },
    });
    expect(sigma.node("1")).toMatchObject({ zIndex: 1 });

    sigma.mouse.isMouseDown = true;
    mouseOver("0");
    expect(sigma.node("1")).toMatchObject({ zIndex: 1 });
    sigma.mouse.isMouseDown = false;

    mouseOver("0");
    expect(sigma.node("0")).toMatchObject({ zIndex: 3, label: "" });
    expect(sigma.node("2")).toMatchObject({ zIndex: 2, forceLabel: true });
    expect(sigma.node("1")).toMatchObject({ zIndex: 0, label: "" });
    expect(sigma.edge("0")).toMatchObject({ zIndex: 2 });
    expect(sigma.edge("1")).toMatchObject({ zIndex: 0 });

    const note = await waitFor(() => floatingNote()!);
    expect(note.textContent).toBe("Invented Set AHarbour Lights2 devices");
    expect(note.querySelector("a")).toBeNull();

    act(() => sigma.camera.emit("updated"));
    expect(sigma.node("1")).toMatchObject({ zIndex: 1 });

    mouseOver("0");
    sigma.emit("leaveNode", { node: "0" });
    expect(sigma.node("1")).toMatchObject({ zIndex: 1 });
  });

  it("pins on click with link popover, outranks hover, and clears on second click, stage click, or Escape", async () => {
    const { canvas } = renderWeb();

    sigma.emit("clickNode", { node: "2" });
    const note = await waitFor(() => popover()!);
    expect(note.getAttribute("aria-label")).toBe("Glasshall Verb");
    expect(note.querySelector("a")?.getAttribute("href")).toBe(
      "/project/7/plugins?device=Glasshall"
    );

    mouseOver("3");
    expect(sigma.node("1")).toMatchObject({ zIndex: 2 });
    sigma.emit("leaveNode", { node: "3" });

    sigma.emit("clickNode", { node: "2" });
    await waitFor(() => expect(popover()).toBeNull());

    sigma.emit("clickNode", { node: "0" });
    await waitFor(() => popover()!);
    sigma.emit("clickStage");
    expect(sigma.node("1")).toMatchObject({ zIndex: 1 });

    sigma.emit("clickNode", { node: "0" });
    fireEvent.keyDown(canvas, { key: "Escape" });
    expect(sigma.node("1")).toMatchObject({ zIndex: 1 });
  });

  it("frames search matches and restores neutral state when nothing matches", () => {
    const { search } = renderWeb();

    search("glasshall");
    expect(sigma.node("2")).toMatchObject({ zIndex: 2 });
    expect(sigma.node("0")).toMatchObject({ zIndex: 0 });
    expect(sigma.camera.animate).toHaveBeenCalledTimes(1);

    search("nothing by this name");
    expect(sigma.node("0")).toMatchObject({ zIndex: 1 });
    expect(sigma.camera.animate).toHaveBeenCalledTimes(1);
  });

  it("preserves graph instance across equal keys and rebuilds on new key", () => {
    const { rerender } = renderWeb();
    const first = containerProps.at(-1)?.graph;

    rerender(
      <Constellation data={{ ...DATA, nodes: [...DATA.nodes] }} label="x" />
    );
    expect(containerProps.at(-1)?.graph).toBe(first);

    rerender(<Constellation data={{ ...DATA, key: "web-2" }} label="x" />);
    expect(containerProps.at(-1)?.graph).not.toBe(first);
  });

  it("shows fallback message when WebGL context is lost", () => {
    const { getByText } = renderWeb();

    act(() => {
      sigma.canvas.dispatchEvent(new Event("webglcontextlost"));
    });
    expect(getByText("Your browser can't draw the web.")).toBeTruthy();
  });

  it("guards single-finger page scroll on coarse pointers until tapped and releases on Done or outside tap", async () => {
    const orig = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia;
    try {
      const { canvas, getByRole, queryByRole } = renderWeb();
      expect(canvas.className).toContain("pointer-events-none");
      const explore = getByRole("button", { name: "Tap to explore" });
      expect(queryByRole("button", { name: "Done" })).toBeNull();

      fireEvent.click(explore);
      expect(canvas.className).not.toContain("pointer-events-none");
      expect(canvas.className).toContain("touch-none");
      expect(queryByRole("button", { name: "Tap to explore" })).toBeNull();

      sigma.emit("clickNode", { node: "2" });
      const note = await waitFor(() => popover()!);
      const link = note.querySelector("a")!;
      expect(link.className).toContain("coarse:min-h-11");

      fireEvent.click(getByRole("button", { name: "Done" }));
      expect(canvas.className).toContain("pointer-events-none");
      expect(getByRole("button", { name: "Tap to explore" })).toBeTruthy();

      fireEvent.click(getByRole("button", { name: "Tap to explore" }));
      expect(canvas.className).not.toContain("pointer-events-none");
      fireEvent.pointerDown(document.body);
      expect(canvas.className).toContain("pointer-events-none");
    } finally {
      window.matchMedia = orig;
    }
  });

  it("truncates long labels and culls colliding label bounding boxes per frame", () => {
    renderWeb();
    const initialSettings = containerProps.at(-1)?.settings ?? {};
    const drawNodeLabel = initialSettings.defaultDrawNodeLabel as (
      context: CanvasRenderingContext2D,
      data: {
        x: number;
        y: number;
        size: number;
        label: string;
        halo?: string;
        labelColor?: string;
      },
      settings: {
        labelSize: number;
        labelFont: string;
        labelWeight: string;
        labelColor: { color: string };
      }
    ) => void;
    expect(typeof drawNodeLabel).toBe("function");

    const drawn: { text: string; x: number; y: number }[] = [];
    const ctx = {
      font: "",
      lineWidth: 0,
      lineJoin: "miter",
      strokeStyle: "",
      fillStyle: "",
      measureText: (text: string) => ({ width: text.length * 7 }),
      strokeText() {},
      fillText(text: string, x: number, y: number) {
        drawn.push({ text, x, y });
      },
    } as unknown as CanvasRenderingContext2D;
    const renderSettings = {
      labelSize: 11,
      labelFont: "monospace",
      labelWeight: "400",
      labelColor: { color: "#111" },
    };

    sigma.emit("beforeRender");

    // First node: overly long sample filename gets truncated with an ellipsis.
    const longName =
      "2026-11-18_Analog_Bass_Layer_Sub_Resampled_Take_04_Final_Master.wav";
    drawNodeLabel(
      ctx,
      { x: 100, y: 100, size: 4, label: longName },
      renderSettings
    );
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.text.endsWith("…")).toBe(true);
    expect(drawn[0]!.text.length).toBeLessThan(longName.length);

    // Second node overlaps the first label's bounding box -> culled.
    drawNodeLabel(
      ctx,
      { x: 140, y: 102, size: 4, label: "Colliding Sample.wav" },
      renderSettings
    );
    expect(drawn).toHaveLength(1);

    // Third node sits clearly below the first -> drawn.
    drawNodeLabel(
      ctx,
      { x: 100, y: 140, size: 4, label: "Kick 01.wav" },
      renderSettings
    );
    expect(drawn).toHaveLength(2);
    expect(drawn[1]!.text).toBe("Kick 01.wav");

    // Hover drawer truncates long labels without being culled by static boxes.
    const drawNodeHover =
      initialSettings.defaultDrawNodeHover as typeof drawNodeLabel;
    drawNodeHover(
      ctx,
      { x: 140, y: 102, size: 4, label: longName },
      renderSettings
    );
    expect(drawn).toHaveLength(3);
    expect(drawn[2]!.text.endsWith("…")).toBe(true);

    // Next render frame resets collision tracking, so the earlier slot can draw again.
    drawn.length = 0;
    sigma.emit("beforeRender");
    drawNodeLabel(
      ctx,
      { x: 140, y: 102, size: 4, label: "Colliding Sample.wav" },
      renderSettings
    );
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.text).toBe("Colliding Sample.wav");
  });

  it("resets pinned/hovered/lit graph state when data.key changes so partialGraph never references stale nodes", async () => {
    const { rerender } = renderWeb();

    sigma.emit("clickNode", { node: "2" });
    await waitFor(() => expect(popover()).not.toBeNull());
    expect(sigma.node("0")).toMatchObject({ zIndex: 2 });

    sigma.refreshCalls.length = 0;
    const smaller: ConstellationData = {
      key: "web-smaller",
      nodes: [DATA.nodes[0]!],
      edges: [],
    };
    rerender(<Constellation data={smaller} label="x" />);

    await waitFor(() => expect(popover()).toBeNull());
    expect(sigma.node("0")).toMatchObject({ zIndex: 1 });

    // Subsequent hover on the new graph must never include stale node/edge keys
    // from the previous dataset in sigma.refresh({ partialGraph }).
    sigma.refreshCalls.length = 0;
    mouseOver("0");
    for (const call of sigma.refreshCalls) {
      const partial = (
        call as { partialGraph?: { nodes?: string[]; edges?: string[] } }
      )?.partialGraph;
      if (partial) {
        expect(partial.nodes ?? []).not.toContain("2");
        expect(partial.edges ?? []).toEqual([]);
      }
    }
  });

  it("keeps PopoverContent mounted across close so AnimatePresence completes Base UI unmount", async () => {
    popoverExitCompletions = 0;
    renderWeb();

    sigma.emit("clickNode", { node: "2" });
    await waitFor(() => expect(popover()).not.toBeNull());

    sigma.emit("clickStage");
    await waitFor(() => expect(popover()).toBeNull());
    expect(popoverExitCompletions).toBe(1);
  });

  it("cycles nodes with [ and ], pans camera, announces active node, pins with Enter/Space, tabs to link, and returns focus on Escape", async () => {
    const { canvas, getByRole } = renderWeb();

    const descId = canvas.getAttribute("aria-describedby");
    expect(descId).toBeTruthy();
    expect(document.getElementById(descId!)?.textContent).toContain("[");
    act(() => canvas.focus());

    fireEvent.keyDown(canvas, { key: "]" });
    expect(sigma.node("0")).toMatchObject({ zIndex: 3, label: "" });
    expect(sigma.node("2")).toMatchObject({ zIndex: 2, forceLabel: true });
    expect(sigma.camera.animate).toHaveBeenLastCalledWith(
      { x: 0, y: 0.5 },
      { duration: 120 }
    );
    const note = await waitFor(() => floatingNote()!);
    expect(note.textContent).toBe("Invented Set AHarbour Lights2 devices");

    const status = getByRole("status");
    await waitFor(() => {
      expect(status.textContent).toContain("Invented Set A");
      expect(status.textContent).toContain("Harbour Lights");
      expect(status.textContent).toContain("2 neighbors");
    });

    // Stepping backward wraps to the last node.
    fireEvent.keyDown(canvas, { key: "[" });
    expect(sigma.node("3")).toMatchObject({ zIndex: 3, label: "" });
    await waitFor(() => {
      expect(status.textContent).toContain("Compressor");
      expect(status.textContent).toContain("1 neighbor");
    });

    // Step forward twice to reach Glasshall Verb (index 2, has link).
    fireEvent.keyDown(canvas, { key: "]" });
    fireEvent.keyDown(canvas, { key: "]" });
    fireEvent.keyDown(canvas, { key: "]" });
    expect(sigma.node("2")).toMatchObject({ zIndex: 3, label: "" });

    // Enter pins the active node and announces pinned state.
    fireEvent.keyDown(canvas, { key: "Enter" });
    const pop = await waitFor(() => popover()!);
    const link = pop.querySelector("a")!;
    expect(link.getAttribute("href")).toBe(
      "/project/7/plugins?device=Glasshall"
    );
    expect(status.textContent).toContain("Glasshall Verb");
    expect(status.textContent).toContain("pinned");

    // Tab from the canvas moves focus into the pinned popover link.
    fireEvent.keyDown(canvas, { key: "Tab" });
    expect(document.activeElement).toBe(link);

    // Escape from the link unpins and returns focus to the canvas wrapper.
    fireEvent.keyDown(link, { key: "Escape" });
    await waitFor(() => expect(popover()).toBeNull());
    expect(document.activeElement).toBe(canvas);
    expect(sigma.node("1")).toMatchObject({ zIndex: 1 });

    // Space also pins and unpins the focused node.
    fireEvent.keyDown(canvas, { key: "]" });
    fireEvent.keyDown(canvas, { key: " " });
    await waitFor(() => expect(popover()).not.toBeNull());
    fireEvent.keyDown(canvas, { key: " " });
    await waitFor(() => expect(popover()).toBeNull());
  });

  it("keeps hover FloatingNote open when pointer moves onto it and dismisses on Escape without moving focus", async () => {
    const { canvas } = renderWeb();
    act(() => canvas.focus());

    mouseOver("0");
    const note = await waitFor(() => floatingNote()!);

    // Leaving the node starts the grace period; entering the note keeps it open.
    sigma.emit("leaveNode", { node: "0" });
    fireEvent.pointerEnter(note);
    await new Promise((resolve) => setTimeout(resolve, 160));
    expect(floatingNote()).not.toBeNull();

    // Pressing Escape dismisses the note while keeping focus on the canvas.
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(floatingNote()).toBeNull());
    expect(document.activeElement).toBe(canvas);

    // Leaving both node and note closes the note after the grace delay.
    mouseOver("0");
    const note2 = await waitFor(() => floatingNote()!);
    sigma.emit("leaveNode", { node: "0" });
    fireEvent.pointerEnter(note2);
    fireEvent.pointerLeave(note2);
    await waitFor(() => expect(floatingNote()).toBeNull());
  });

  it("gates wheel zoom behind Ctrl or Cmd while letting plain wheel scroll the page", () => {
    const { canvas } = renderWeb();
    const sigmaContainer =
      canvas.querySelector<HTMLElement>(".sigma-container")!;
    expect(sigmaContainer).not.toBeNull();

    const received: { ctrlKey: boolean; metaKey: boolean }[] = [];
    sigmaContainer.addEventListener("wheel", (event) => {
      received.push({ ctrlKey: event.ctrlKey, metaKey: event.metaKey });
    });

    const wheelEvent = (init: WheelEventInit) => {
      const event = new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        ...init,
      });
      // happy-dom's WheelEvent constructor drops MouseEvent modifier flags.
      if (event.ctrlKey !== Boolean(init.ctrlKey)) {
        Object.defineProperty(event, "ctrlKey", {
          value: Boolean(init.ctrlKey),
        });
      }
      if (event.metaKey !== Boolean(init.metaKey)) {
        Object.defineProperty(event, "metaKey", {
          value: Boolean(init.metaKey),
        });
      }
      return event;
    };

    const plain = wheelEvent({ deltaY: 120 });
    sigmaContainer.dispatchEvent(plain);
    expect(received).toHaveLength(0);
    expect(plain.defaultPrevented).toBe(false);

    const withCtrl = wheelEvent({ deltaY: -120, ctrlKey: true });
    sigmaContainer.dispatchEvent(withCtrl);
    expect(received).toEqual([{ ctrlKey: true, metaKey: false }]);

    const withMeta = wheelEvent({ deltaY: -120, metaKey: true });
    sigmaContainer.dispatchEvent(withMeta);
    expect(received).toEqual([
      { ctrlKey: true, metaKey: false },
      { ctrlKey: false, metaKey: true },
    ]);
  });
});
