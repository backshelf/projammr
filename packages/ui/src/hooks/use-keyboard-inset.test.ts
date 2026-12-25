import {
  isEditableElement,
  keyboardInset,
  useKeyboardBottomOffset,
  useKeyboardInset,
} from "@workspace/ui/hooks/use-keyboard-inset";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { renderHook, act, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  unstubAllGlobals();
});

const makeViewport = (height = 844) => {
  const listeners = new Map<string, () => void>();
  const removed: string[] = [];
  const vp = {
    height,
    offsetTop: 0,
    scale: 1,
    addEventListener: (type: string, listener: () => void) => {
      listeners.set(type, listener);
    },
    removeEventListener: (type: string) => {
      removed.push(type);
      listeners.delete(type);
    },
  };
  return { vp, listeners, removed };
};

describe("useKeyboardInset", () => {
  it("computes visualViewport shortfalls and distinguishes editable controls", () => {
    expect(keyboardInset(844, { height: 844, offsetTop: 0 })).toBe(0);
    expect(keyboardInset(844, { height: 508, offsetTop: 0 })).toBe(336);
    expect(keyboardInset(844, { height: 400, offsetTop: 100 })).toBe(344);

    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    const button = document.createElement("button");

    expect(isEditableElement(input)).toBe(true);
    expect(isEditableElement(textarea)).toBe(true);
    expect(isEditableElement(select)).toBe(true);
    expect(isEditableElement(editable)).toBe(true);
    expect(isEditableElement(checkbox)).toBe(false);
    expect(isEditableElement(button)).toBe(false);
  });

  it("tracks iOS visualViewport resize and removes listeners on unmount", () => {
    const { vp, listeners, removed } = makeViewport();
    stubGlobal("visualViewport", vp);
    stubGlobal("innerHeight", 844);

    const { result, unmount } = renderHook(() => useKeyboardInset());
    expect(result.current).toBe(0);

    act(() => {
      vp.height = 508;
      listeners.get("resize")?.();
    });
    expect(result.current).toBe(336);

    unmount();
    expect(removed.sort()).toEqual(["resize", "scroll"]);
  });

  it("handles Android resizes-content open/blur/restore and ignores unfocused or toolbar-sized shrinks", () => {
    const { vp } = makeViewport();
    stubGlobal("visualViewport", vp);
    stubGlobal("innerWidth", 390);
    stubGlobal("innerHeight", 844);

    const input = document.createElement("input");
    document.body.appendChild(input);
    const { result } = renderHook(() => useKeyboardInset());

    // Shrink without editable focus ignored
    act(() => {
      stubGlobal("innerHeight", 520);
      vp.height = 520;
      window.dispatchEvent(new Event("resize"));
    });
    expect(result.current).toBe(0);

    // Restore, focus, small toolbar shrink ignored
    act(() => {
      stubGlobal("innerHeight", 844);
      vp.height = 844;
      window.dispatchEvent(new Event("resize"));
      input.focus();
      input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      stubGlobal("innerHeight", 780);
      vp.height = 780;
      window.dispatchEvent(new Event("resize"));
    });
    expect(result.current).toBe(0);

    // Keyboard open, blur reset, then reopen and resize dismiss
    act(() => {
      stubGlobal("innerHeight", 520);
      vp.height = 520;
      window.dispatchEvent(new Event("resize"));
    });
    expect(result.current).toBe(324);

    act(() => {
      input.blur();
      input.dispatchEvent(
        new FocusEvent("focusout", { bubbles: true, relatedTarget: null })
      );
    });
    expect(result.current).toBe(0);

    act(() => {
      stubGlobal("innerHeight", 844);
      vp.height = 844;
      window.dispatchEvent(new Event("resize"));
      input.focus();
      input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      stubGlobal("innerHeight", 520);
      vp.height = 520;
      window.dispatchEvent(new Event("resize"));
    });
    expect(result.current).toBe(324);

    act(() => {
      stubGlobal("innerHeight", 844);
      vp.height = 844;
      window.dispatchEvent(new Event("resize"));
    });
    expect(result.current).toBe(0);
  });

  it("preserves inset across rotation and handles multi-step resize firing before focusin", () => {
    const { vp } = makeViewport();
    stubGlobal("visualViewport", vp);
    stubGlobal("innerWidth", 390);
    stubGlobal("innerHeight", 844);

    const input = document.createElement("input");
    document.body.appendChild(input);
    const { result } = renderHook(() => useKeyboardInset());

    act(() => {
      stubGlobal("innerHeight", 700);
      vp.height = 700;
      window.dispatchEvent(new Event("resize"));
      stubGlobal("innerHeight", 650);
      vp.height = 650;
      window.dispatchEvent(new Event("resize"));
      input.focus();
      input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    expect(result.current).toBe(194);

    // Rotate to landscape while keyboard stays open, then dismiss
    act(() => {
      stubGlobal("innerWidth", 640);
      stubGlobal("innerHeight", 180);
      vp.height = 180;
      window.dispatchEvent(new Event("resize"));
    });
    expect(result.current).toBeGreaterThan(0);

    act(() => {
      stubGlobal("innerHeight", 390);
      vp.height = 390;
      window.dispatchEvent(new Event("resize"));
    });
    expect(result.current).toBe(0);
  });

  it("does not reset baseline when a second subscriber mounts while keyboard is open", () => {
    const { vp } = makeViewport();
    stubGlobal("visualViewport", vp);
    stubGlobal("innerWidth", 390);
    stubGlobal("innerHeight", 844);

    const input = document.createElement("input");
    document.body.appendChild(input);
    const first = renderHook(() => useKeyboardInset());

    act(() => {
      input.focus();
      input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      stubGlobal("innerHeight", 500);
      vp.height = 500;
      window.dispatchEvent(new Event("resize"));
    });
    expect(first.result.current).toBe(344);

    const second = renderHook(() => useKeyboardInset());
    expect(first.result.current).toBe(344);
    expect(second.result.current).toBe(344);

    second.unmount();
    expect(first.result.current).toBe(344);
  });

  it("keeps inset active during iOS visualViewport scroll and reports 0 bottom offset without snapping to null", () => {
    const { vp, listeners } = makeViewport(844);
    stubGlobal("visualViewport", vp);
    stubGlobal("innerWidth", 390);
    stubGlobal("innerHeight", 844);

    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    document.body.appendChild(editable);

    const inset = renderHook(() => useKeyboardInset());
    const offset = renderHook(() => useKeyboardBottomOffset());
    expect(inset.result.current).toBe(0);
    expect(offset.result.current).toBeNull();

    // Keyboard opens on iOS: visualViewport shrinks while innerHeight stays 844
    act(() => {
      editable.focus();
      editable.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      vp.height = 544;
      vp.offsetTop = 0;
      listeners.get("resize")?.();
    });
    expect(inset.result.current).toBe(300);
    expect(offset.result.current).toBe(300);

    // Scrolling visualViewport so height + offsetTop === innerHeight keeps keyboard active at 0px bottom
    act(() => {
      vp.offsetTop = 300;
      listeners.get("scroll")?.();
    });
    expect(inset.result.current).toBe(300);
    expect(offset.result.current).toBe(0);

    // Pinch-zoom does not falsely keep keyboard active
    act(() => {
      vp.scale = 1.5;
      listeners.get("resize")?.();
    });
    expect(inset.result.current).toBe(0);
    expect(offset.result.current).toBeNull();

    // Restore scale and dismiss keyboard
    act(() => {
      vp.scale = 1;
      vp.height = 844;
      vp.offsetTop = 0;
      listeners.get("resize")?.();
    });
    expect(inset.result.current).toBe(0);
    expect(offset.result.current).toBeNull();
  });

  it("reports 0 bottom offset on Android resizes-content while keyboard is open and null when dismissed", () => {
    const { vp } = makeViewport(844);
    stubGlobal("visualViewport", vp);
    stubGlobal("innerWidth", 390);
    stubGlobal("innerHeight", 844);

    const input = document.createElement("input");
    document.body.appendChild(input);

    const offset = renderHook(() => useKeyboardBottomOffset());
    expect(offset.result.current).toBeNull();

    act(() => {
      input.focus();
      input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      stubGlobal("innerHeight", 520);
      vp.height = 520;
      window.dispatchEvent(new Event("resize"));
    });
    expect(offset.result.current).toBe(0);

    act(() => {
      stubGlobal("innerHeight", 844);
      vp.height = 844;
      window.dispatchEvent(new Event("resize"));
    });
    expect(offset.result.current).toBeNull();
  });
});
