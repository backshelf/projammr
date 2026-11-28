import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { act, renderHook } from "@testing-library/react";
import { createElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";

import { usePeekRow } from "./use-peek-row";

const ORIGIN = "http://localhost";

function setUrl(url: string) {
  window.history.replaceState(null, "", url);
}

function url() {
  return window.location.pathname + window.location.search;
}

beforeEach(() => {
  (
    window as unknown as { happyDOM: { setURL(url: string): void } }
  ).happyDOM.setURL(ORIGIN);
  setUrl("/project/1/tracks");
});
afterEach(() => setUrl("/"));

describe("usePeekRow", () => {
  it("renders closed during SSR and hydration, then adopts a valid URL peek param", async () => {
    setUrl("/project/1/tracks?peek=7");
    const seen: (number | null)[] = [];
    function Probe() {
      const [peekId] = usePeekRow(true);
      seen.push(peekId);
      return null;
    }
    const container = document.createElement("div");
    container.innerHTML = renderToString(createElement(Probe));
    expect(seen).toEqual([null]);
    seen.length = 0;

    let root!: ReturnType<typeof hydrateRoot>;
    await act(async () => {
      root = hydrateRoot(container, createElement(Probe));
    });

    expect(seen[0]).toBeNull();
    expect(seen.at(-1)).toBe(7);
    await act(async () => root.unmount());

    setUrl("/project/1/tracks?peek=abc");
    expect(renderHook(() => usePeekRow(true)).result.current[0]).toBeNull();
  });

  it("pushes on open preserving other params, skips duplicate writes, and replaces on close", () => {
    setUrl("/project/1/tracks?sort=title");
    const { result } = renderHook(() => usePeekRow(true));

    const beforeOpen = window.history.length;
    act(() => result.current[1](4));
    expect(result.current[0]).toBe(4);
    expect(url()).toBe("/project/1/tracks?sort=title&peek=4");
    expect(window.history.length).toBe(beforeOpen + 1);

    const afterOpen = window.history.length;
    act(() => result.current[1](4));
    expect(window.history.length).toBe(afterOpen);

    act(() => result.current[1](null));
    expect(result.current[0]).toBeNull();
    expect(url()).toBe("/project/1/tracks?sort=title");
    expect(window.history.length).toBe(afterOpen);
  });

  it("syncs with popstate when persisting", () => {
    const { result } = renderHook(() => usePeekRow(true));

    setUrl("/project/1/tracks?peek=9");
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(result.current[0]).toBe(9);

    setUrl("/project/1/tracks");
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(result.current[0]).toBeNull();
  });

  it("stays local and ignores URL adoption, writes, and popstate when persist is false", () => {
    setUrl("/project/1/tracks?peek=7");
    const { result } = renderHook(() => usePeekRow(false));
    expect(result.current[0]).toBeNull();

    const before = window.history.length;
    act(() => result.current[1](4));
    expect(result.current[0]).toBe(4);
    expect(url()).toBe("/project/1/tracks?peek=7");
    expect(window.history.length).toBe(before);

    setUrl("/project/1/tracks?peek=9");
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(result.current[0]).toBe(4);
  });
});
