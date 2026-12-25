import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import {
  type PatchCable,
  type PatchNode,
  layoutPatchbay,
} from "@workspace/ui/lib/patchbay";
import { MotionProvider } from "../motion-provider";
import { Patchbay } from "./patchbay";
import { PatchbayControls } from "./patchbay-controls";

const scrollIntoView = mock<(options?: ScrollIntoViewOptions) => void>();

beforeEach(() => {
  scrollIntoView.mockClear();
  Element.prototype.scrollIntoView = scrollIntoView;
});

afterEach(cleanup);

const sets: PatchNode[] = [
  { id: "s1", label: "Anthem", meta: "Track one", href: "/session/1" },
  { id: "s2", label: "Ballad" },
  { id: "s3", label: "Coda" },
];

const samples: PatchNode[] = [
  { id: "x.wav", label: "x.wav", meta: "Drums" },
  { id: "pipe|x.wav", label: "pipe|x.wav" },
];

const cables: PatchCable[] = [
  { left: "s2", right: "x.wav" },
  { left: "s3", right: "x.wav" },
  { left: "s1", right: "pipe|x.wav" },
  { left: "s3", right: "pipe|x.wav" },
];

const bay = (extra?: React.ReactNode) => (
  <PatchbayControls>
    <Patchbay
      layout={layoutPatchbay(sets, samples, cables)}
      leftHead="Sets"
      rightHead="Samples"
      summary="3 sets share 2 samples."
    />
    {extra}
  </PatchbayControls>
);

function renderBay(extra?: React.ReactNode) {
  const result = render(bay(extra), { wrapper: MotionProvider });
  const root = result.container.querySelector<HTMLElement>("[data-pb-root]")!;
  return { ...result, root };
}

const node = (root: HTMLElement, id: string) =>
  [...root.querySelectorAll<HTMLElement>("[data-pb-node]")].find(
    (element) => element.getAttribute("data-pb-node") === id
  )!;
const buttonOf = (root: HTMLElement, id: string) =>
  node(root, id).querySelector<HTMLButtonElement>("button")!;
const nodeOf = (element: Element | null) =>
  element!.closest<HTMLElement>("[data-pb-node]")!;
const hot = (element: Element) => element.hasAttribute("data-hot");
const lit = (root: HTMLElement, selector: string, attribute: string) =>
  [...root.querySelectorAll(`${selector}[data-hot]`)]
    .map((element) => element.getAttribute(attribute))
    .sort();
const litNodes = (root: HTMLElement) =>
  lit(root, "[data-pb-node]", "data-pb-node");
const litCables = (root: HTMLElement) =>
  lit(root, "[data-pb-cable]", "data-pb-cable");
const note = () => document.body.querySelector<HTMLElement>("body > .fixed");

const focus = (element: HTMLElement) => act(() => element.focus());
const blur = (element: HTMLElement) => act(() => element.blur());
const hover = (element: Element) =>
  fireEvent.pointerOver(element, { pointerType: "mouse" });

describe("PatchbayControls", () => {
  it("lights hovered nodes and pipe-safe cables, dims rest, clears on leave, and ignores touch hover", () => {
    const { root, container } = renderBay();

    fireEvent.pointerOver(node(root, "s2"), { pointerType: "touch" });
    expect(root.hasAttribute("data-dim")).toBe(false);

    hover(node(root, "x.wav"));
    expect(root.hasAttribute("data-dim")).toBe(true);
    expect(litNodes(root)).toEqual(["s2", "s3", "x.wav"]);
    expect(litCables(root)).toEqual(["s2|x.wav", "s3|x.wav"]);

    hover(node(root, "pipe|x.wav"));
    expect(litCables(root)).toEqual(["s1|pipe|x.wav", "s3|pipe|x.wav"]);
    expect(litNodes(root)).toEqual(["pipe|x.wav", "s1", "s3"]);

    fireEvent.pointerLeave(container.firstElementChild!);
    expect(root.hasAttribute("data-dim")).toBe(false);
    expect(litNodes(root)).toEqual([]);
  });

  it("pins on click against hover/blur, switches pins, and unpins on second tap or Escape", () => {
    const { root, container } = renderBay();

    focus(node(root, "s2"));
    fireEvent.click(node(root, "s2"));
    hover(node(root, "s1"));
    fireEvent.pointerLeave(container.firstElementChild!);
    focus(node(root, "s3"));
    blur(node(root, "s3"));
    expect(litNodes(root)).toEqual(["s2", "x.wav"]);

    fireEvent.click(node(root, "s1"));
    expect(litNodes(root)).toEqual(["pipe|x.wav", "s1"]);

    fireEvent.keyDown(node(root, "s1"), { key: "Escape" });
    expect(root.hasAttribute("data-dim")).toBe(false);

    focus(node(root, "s2"));
    fireEvent.click(node(root, "s2"));
    fireEvent.click(node(root, "s2"));
    expect(litNodes(root)).toEqual([]);
  });

  it("lights on keyboard focus with floating note, clears on blur, and recovers after outside pointerup", () => {
    const { root } = renderBay();

    expect(node(root, "s2").hasAttribute("tabindex")).toBe(false);
    expect(node(root, "s1").hasAttribute("tabindex")).toBe(false);
    expect(buttonOf(root, "s2").getAttribute("type")).toBe("button");
    expect(buttonOf(root, "s2").getAttribute("aria-pressed")).toBe("false");
    expect(node(root, "s1").querySelector("button")).toBeNull();

    focus(buttonOf(root, "x.wav"));
    expect(litNodes(root)).toEqual(["s2", "s3", "x.wav"]);
    expect(note()?.textContent).toBe("x.wavDrums");

    fireEvent.keyDown(buttonOf(root, "x.wav"), { key: "Escape" });
    expect(hot(node(root, "x.wav"))).toBe(true);

    blur(buttonOf(root, "x.wav"));
    expect(root.querySelector("[data-hot]")).toBeNull();

    fireEvent.pointerDown(node(root, "s2"), {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
    });
    fireEvent.pointerUp(document.body, { pointerId: 1 });
    focus(buttonOf(root, "s3"));
    expect(litNodes(root)).toContain("s3");
  });

  it("steps focus and pins across rails with ] and [ while ignoring typing inputs", () => {
    const { root, getByLabelText } = renderBay(<input aria-label="Filter" />);
    const link = node(root, "s1").querySelector("a")!;
    const order = [
      ...root.querySelectorAll('[data-pb-rail="left"] > li'),
      ...root.querySelectorAll('[data-pb-rail="right"] > li'),
    ].map((element) => element.getAttribute("data-pb-node"));

    fireEvent.click(node(root, "s1"));
    focus(link);
    fireEvent.keyDown(link, { key: "]" });
    expect(document.activeElement).toBe(buttonOf(root, order[1]!));
    expect(buttonOf(root, order[1]!).getAttribute("aria-pressed")).toBe("true");
    expect(hot(nodeOf(document.activeElement))).toBe(true);
    expect(hot(node(root, "s1"))).toBe(false);

    fireEvent.keyDown(document.activeElement!, { key: "[" });
    expect(document.activeElement).toBe(link);
    expect(buttonOf(root, order[1]!).getAttribute("aria-pressed")).toBe(
      "false"
    );
    fireEvent.keyDown(link, { key: "[" });
    expect(document.activeElement).toBe(buttonOf(root, order[4]!));
    expect(buttonOf(root, order[4]!).getAttribute("aria-pressed")).toBe("true");
    expect(scrollIntoView).toHaveBeenCalled();

    const input = getByLabelText("Filter");
    focus(input);
    fireEvent.keyDown(input, { key: "]" });
    expect(document.activeElement).toBe(input);
  });

  it("toggles pinning and aria-pressed with Enter and Space on non-link buttons, and clears on Escape", async () => {
    const { root } = renderBay();
    const s2Button = buttonOf(root, "s2");
    const s3Button = buttonOf(root, "s3");

    focus(s2Button);
    expect(s2Button.getAttribute("aria-pressed")).toBe("false");

    fireEvent.keyDown(s2Button, { key: "Enter" });
    expect(s2Button.getAttribute("aria-pressed")).toBe("true");
    expect(litNodes(root)).toEqual(["s2", "x.wav"]);

    fireEvent.keyDown(s2Button, { key: "Enter" });
    expect(s2Button.getAttribute("aria-pressed")).toBe("false");
    expect(litNodes(root)).toEqual([]);

    focus(s3Button);
    fireEvent.keyDown(s3Button, { key: " " });
    expect(s3Button.getAttribute("aria-pressed")).toBe("true");
    expect(litNodes(root)).toEqual(["pipe|x.wav", "s3", "x.wav"]);

    fireEvent.keyDown(s3Button, { key: "Escape" });
    expect(s3Button.getAttribute("aria-pressed")).toBe("false");
    await waitFor(() => expect(note()).toBeNull());
  });

  it("keeps FloatingNote open when moving pointer onto it and dismisses on Escape", async () => {
    const { root, container } = renderBay();

    hover(node(root, "x.wav"));
    const floating = await waitFor(() => note()!);
    expect(floating.textContent).toBe("x.wavDrums");

    fireEvent.pointerLeave(container.firstElementChild!);
    fireEvent.pointerEnter(floating);
    await new Promise((resolve) => setTimeout(resolve, 160));
    expect(note()).not.toBeNull();

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(note()).toBeNull());

    hover(node(root, "x.wav"));
    const floating2 = await waitFor(() => note()!);
    fireEvent.pointerLeave(container.firstElementChild!);
    fireEvent.pointerEnter(floating2);
    fireEvent.pointerLeave(floating2);
    await waitFor(() => expect(note()).toBeNull());
  });

  it("clears stale lighting across re-renders", () => {
    const { root, rerender } = renderBay();
    hover(node(root, "s2"));
    fireEvent.pointerLeave(root.parentElement!);
    act(() => node(root, "s3").setAttribute("data-hot", ""));
    rerender(bay(<span />));
    expect(root.querySelector("[data-hot]")).toBeNull();
  });

  it("opens an accessible popover on tap instead of a hover note on coarse pointers", async () => {
    const orig = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia;
    try {
      const { root } = renderBay();
      hover(node(root, "s2"));
      expect(root.hasAttribute("data-dim")).toBe(false);

      fireEvent.click(node(root, "x.wav"));
      expect(litNodes(root)).toEqual(["s2", "s3", "x.wav"]);
      expect(note()).toBeNull();
      const popover = await waitFor(() => {
        const found = document.body.querySelector(
          '[data-slot="popover-content"]'
        );
        expect(found).not.toBeNull();
        return found!;
      });
      expect(popover.getAttribute("aria-label")).toBe("x.wav");
      expect(popover.textContent).toBe("x.wavDrums");
    } finally {
      window.matchMedia = orig;
    }
  });

  it("prevents immediate navigation on coarse tap of a linked node, pins cables, and exposes Open link in popover", async () => {
    const orig = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia;
    try {
      const { root } = renderBay();
      expect(root.className).toContain("coarse:[--pb-row:44px]");

      const anchor = node(root, "s1").querySelector("a")!;
      const clickEvent = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
      });
      const notPrevented = anchor.dispatchEvent(clickEvent);
      expect(notPrevented).toBe(false);
      expect(litNodes(root)).toEqual(["pipe|x.wav", "s1"]);

      const popover = await waitFor(() => {
        const found = document.body.querySelector(
          '[data-slot="popover-content"]'
        );
        expect(found).not.toBeNull();
        return found!;
      });
      const openLink = popover.querySelector("a");
      expect(openLink?.getAttribute("href")).toBe("/session/1");
      expect(openLink?.textContent).toBe("Open Anthem");
    } finally {
      window.matchMedia = orig;
    }
  });

  it("stacks rails on phone with wrapped metadata and own counts while keeping cross-rail tap highlighting", () => {
    const withOwn = layoutPatchbay(
      sets,
      [...samples, { id: "solo.wav", label: "solo.wav" }],
      [...cables, { left: "s1", right: "solo.wav" }]
    );
    const { container } = render(
      <PatchbayControls>
        <Patchbay
          layout={withOwn}
          leftHead="Sets"
          rightHead="Samples"
          summary="3 sets share 2 samples."
        />
      </PatchbayControls>
    );
    const root = container.querySelector<HTMLElement>("[data-pb-root]")!;
    expect(root.className).toContain("phone:grid-cols-1");

    const cableColumn = root.querySelector("svg")!.parentElement!;
    expect(cableColumn.className).toContain("phone:hidden");

    const s1 = node(root, "s1");
    expect(s1.className).toContain("phone:min-h-11");
    expect(s1.className).toContain("phone:flex-row");
    expect(s1.textContent).toContain("+1 own");
    const meta = s1.querySelector<HTMLElement>("[data-pb-meta]")!;
    expect(meta.parentElement?.className).toContain("phone:flex-wrap");

    fireEvent.click(node(root, "x.wav"));
    expect(litNodes(root)).toEqual(["s2", "s3", "x.wav"]);
  });
});
