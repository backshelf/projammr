import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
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
});
