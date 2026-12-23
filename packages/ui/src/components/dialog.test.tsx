import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import * as React from "react";
import { ModalScopeProvider, type ModalSurface } from "../lib/modal-scope";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./dialog";
import { MotionProvider } from "./motion-provider";

afterEach(cleanup);

const overlay = () =>
  document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]');
const content = () =>
  document.querySelector<HTMLElement>('[data-slot="dialog-content"]');

describe("Dialog", () => {
  it("opens from trigger with accessible title, closes via close button, and fires onOpenChangeComplete once", async () => {
    const onOpenChangeComplete = mock<(open: boolean) => void>();
    render(
      <Dialog onOpenChangeComplete={onOpenChangeComplete}>
        <DialogTrigger asChild>
          <button type="button">Open</button>
        </DialogTrigger>
        <DialogContent>
          <DialogTitle>Delete track</DialogTitle>
        </DialogContent>
      </Dialog>,
      { wrapper: MotionProvider }
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Open" }));
    });
    expect(screen.getByRole("dialog", { name: "Delete track" })).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
    });

    await waitFor(() => expect(content()).toBeNull());
    await waitFor(() =>
      expect(onOpenChangeComplete).toHaveBeenCalledWith(false)
    );
    expect(
      onOpenChangeComplete.mock.calls.filter(([open]) => !open)
    ).toHaveLength(1);
  });

  it("unmounts panel and scrim cleanly on controlled close", async () => {
    const onOpenChangeComplete = mock<(open: boolean) => void>();
    const ui = (open: boolean) => (
      <Dialog open={open} onOpenChangeComplete={onOpenChangeComplete}>
        <DialogContent>
          <DialogTitle>Delete track</DialogTitle>
        </DialogContent>
      </Dialog>
    );
    const { rerender } = render(ui(true), { wrapper: MotionProvider });
    expect(content()).not.toBeNull();

    rerender(ui(false));
    await waitFor(() => {
      expect(content()).toBeNull();
      expect(overlay()).toBeNull();
    });
    expect(
      onOpenChangeComplete.mock.calls.filter(([open]) => !open)
    ).toHaveLength(1);
  });

  it("composes a caller ref with internal popupRef so modalScope confirm still submits the form", () => {
    const surfaces: ModalSurface[] = [];
    const callerRef = React.createRef<HTMLDivElement>();
    const onSubmit = mock((event: React.FormEvent) => event.preventDefault());

    render(
      <MotionProvider>
        <ModalScopeProvider
          push={(surface) => {
            surfaces.push(surface);
            return () => {};
          }}
        >
          <Dialog open>
            <DialogContent ref={callerRef}>
              <DialogTitle>Edit</DialogTitle>
              <form onSubmit={onSubmit}>
                <button type="submit">Save</button>
              </form>
            </DialogContent>
          </Dialog>
        </ModalScopeProvider>
      </MotionProvider>
    );

    expect<HTMLElement | null>(callerRef.current).toBe(content());
    expect(surfaces).toHaveLength(1);
    surfaces[0]!.confirm?.();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("centers vertically within 100dvh minus --keyboard and caps height with dvh and safe-area-inset-top", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Keyboard aware</DialogTitle>
        </DialogContent>
      </Dialog>,
      { wrapper: MotionProvider }
    );

    const popup = content()!;
    expect(popup.className).toContain(
      "top-[calc((100dvh-var(--keyboard,0px))/2)]"
    );
    expect(popup.className).toContain(
      "max-h-[min(85dvh,calc(100dvh-var(--keyboard,0px)-env(safe-area-inset-top)-2rem))]"
    );
    expect(popup.className).not.toContain("top-1/2");
  });
});
