import { render, renderHook } from "@testing-library/react";
import { describe, expect, it, mock } from "bun:test";
import { useEffect, type ReactNode } from "react";
import {
  ModalScopeProvider,
  useModalScope,
  type ModalSurface,
} from "./modal-scope";

function providerWith(push: (surface: ModalSurface) => () => void) {
  return function wrapper({ children }: { children: ReactNode }) {
    return <ModalScopeProvider push={push}>{children}</ModalScopeProvider>;
  };
}

describe("useModalScope", () => {
  it("pushes on open, releases on close and unmount, and no-ops without a provider", () => {
    expect(() =>
      renderHook(() => useModalScope(true, { confirm: () => {} }))
    ).not.toThrow();

    const release = mock();
    const push = mock<(surface: ModalSurface) => () => void>(() => release);

    const { rerender, unmount } = renderHook(
      ({ open }) => useModalScope(open),
      {
        initialProps: { open: false },
        wrapper: providerWith(push),
      }
    );
    expect(push).not.toHaveBeenCalled();

    rerender({ open: true });
    expect(push).toHaveBeenCalledTimes(1);
    rerender({ open: false });
    expect(release).toHaveBeenCalledTimes(1);

    rerender({ open: true });
    unmount();
    expect(release).toHaveBeenCalledTimes(2);
  });

  it("reads the latest confirm callback without re-pushing the modal scope", () => {
    let pushed: ModalSurface | undefined;
    const push = mock((surface: ModalSurface) => {
      pushed = surface;
      return () => {};
    });

    const first = mock();
    const second = mock();
    const { rerender } = renderHook(
      ({ confirm }: { confirm: () => void }) =>
        useModalScope(true, { confirm }),
      { initialProps: { confirm: first }, wrapper: providerWith(push) }
    );
    rerender({ confirm: second });
    expect(push).toHaveBeenCalledTimes(1);

    pushed?.confirm?.();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("pushes before child effects run in the same commit", () => {
    const order: string[] = [];
    const push = mock<(surface: ModalSurface) => () => void>(() => {
      order.push("modal");
      return () => {};
    });

    function Child() {
      useEffect(() => {
        order.push("child");
      }, []);
      return null;
    }
    function Overlay() {
      useModalScope(true);
      return <Child />;
    }

    render(<Overlay />, { wrapper: providerWith(push) });
    expect(order).toEqual(["modal", "child"]);
  });
});
