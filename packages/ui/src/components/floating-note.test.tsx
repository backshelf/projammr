import { afterEach, describe, expect, it, mock } from "bun:test";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { MotionProvider } from "./motion-provider";
import { FloatingNote } from "./floating-note";

afterEach(cleanup);

function makeAnchor(rect: Partial<DOMRect>): HTMLButtonElement {
  const anchor = document.createElement("button");
  const full: DOMRect = {
    x: rect.left ?? 0,
    y: rect.top ?? 0,
    left: rect.left ?? 0,
    top: rect.top ?? 0,
    right: rect.right ?? (rect.left ?? 0) + (rect.width ?? 80),
    bottom: rect.bottom ?? (rect.top ?? 0) + (rect.height ?? 32),
    width: rect.width ?? 80,
    height: rect.height ?? 32,
    toJSON() {
      return {};
    },
  };
  anchor.getBoundingClientRect = () => full;
  document.body.appendChild(anchor);
  return anchor;
}

describe("FloatingNote", () => {
  it("renders nothing when anchor is null", () => {
    render(
      <MotionProvider>
        <FloatingNote anchor={null} placement="beside">
          Hidden note
        </FloatingNote>
      </MotionProvider>
    );

    expect(document.querySelector('[role="presentation"]')).toBeNull();
  });

  it("portals into document.body, measures beside the anchor, and reveals visibility", () => {
    const anchor = makeAnchor({
      left: 100,
      top: 120,
      right: 180,
      bottom: 152,
      width: 80,
      height: 32,
    });

    try {
      const { rerender } = render(
        <MotionProvider>
          <FloatingNote anchor={anchor} placement="beside">
            Status details
          </FloatingNote>
        </MotionProvider>
      );

      const note = document.querySelector<HTMLElement>('[role="presentation"]');
      expect(note).not.toBeNull();
      expect(note?.parentElement).toBe(document.body);
      expect(note?.textContent).toBe("Status details");
      expect(note?.style.visibility).toBe("visible");
      expect(note?.style.left).toBe("188px");
      expect(note?.style.top).toBe("120px");

      // Re-rendering with a new className keeps the note visible.
      rerender(
        <MotionProvider>
          <FloatingNote
            anchor={anchor}
            placement="beside"
            className="custom-note"
          >
            Status details
          </FloatingNote>
        </MotionProvider>
      );
      expect(note?.style.visibility).toBe("visible");
      expect(note?.classList.contains("custom-note")).toBe(true);
    } finally {
      anchor.remove();
    }
  });

  it("places above the anchor when there is room, and falls below near the top edge", () => {
    const lowAnchor = makeAnchor({
      left: 200,
      top: 200,
      right: 280,
      bottom: 232,
      width: 80,
      height: 32,
    });
    const topAnchor = makeAnchor({
      left: 200,
      top: 4,
      right: 280,
      bottom: 36,
      width: 80,
      height: 32,
    });

    try {
      const { rerender } = render(
        <MotionProvider>
          <FloatingNote anchor={lowAnchor} placement="above">
            Pin note
          </FloatingNote>
        </MotionProvider>
      );

      const note = document.querySelector<HTMLElement>('[role="presentation"]');
      expect(note).not.toBeNull();
      // offsetHeight is 0 in happy-dom, so above = 200 - 8 - 0 = 192.
      expect(note?.style.top).toBe("192px");

      rerender(
        <MotionProvider>
          <FloatingNote anchor={topAnchor} placement="above">
            Pin note
          </FloatingNote>
        </MotionProvider>
      );
      // above = 4 - 8 = -4 < GAP (8), so it falls below rect.bottom + GAP = 44.
      expect(note?.style.top).toBe("44px");
    } finally {
      lowAnchor.remove();
      topAnchor.remove();
    }
  });

  it("allows pointer hover without pointer-events-none and invokes onDismiss on Escape only while mounted", () => {
    const anchor = makeAnchor({ left: 100, top: 100, width: 80, height: 32 });
    const onPointerEnter = mock(() => {});
    const onPointerLeave = mock(() => {});
    const onDismiss = mock(() => {});

    try {
      const { rerender } = render(
        <MotionProvider>
          <FloatingNote
            anchor={anchor}
            placement="beside"
            onPointerEnter={onPointerEnter}
            onPointerLeave={onPointerLeave}
            onDismiss={onDismiss}
          >
            Hoverable note
          </FloatingNote>
        </MotionProvider>
      );

      const note = document.querySelector<HTMLElement>(
        '[role="presentation"]'
      )!;
      expect(note.className).not.toContain("pointer-events-none");

      fireEvent.pointerEnter(note);
      fireEvent.pointerLeave(note);
      expect(onPointerEnter).toHaveBeenCalledTimes(1);
      expect(onPointerLeave).toHaveBeenCalledTimes(1);

      fireEvent.keyDown(document, { key: "Enter" });
      expect(onDismiss).toHaveBeenCalledTimes(0);

      fireEvent.keyDown(document, { key: "Escape" });
      expect(onDismiss).toHaveBeenCalledTimes(1);

      rerender(
        <MotionProvider>
          <FloatingNote anchor={null} placement="beside" onDismiss={onDismiss}>
            Hoverable note
          </FloatingNote>
        </MotionProvider>
      );

      fireEvent.keyDown(document, { key: "Escape" });
      expect(onDismiss).toHaveBeenCalledTimes(1);
    } finally {
      anchor.remove();
    }
  });
});
