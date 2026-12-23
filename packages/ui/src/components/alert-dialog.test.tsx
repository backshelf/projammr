import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { MouseEvent } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "./alert-dialog";
import { MotionProvider } from "./motion-provider";

afterEach(cleanup);

const content = () =>
  document.querySelector<HTMLElement>('[data-slot="alert-dialog-content"]');

function renderAlert(onActionClick?: (event: MouseEvent) => void) {
  const onOpenChange = mock<(open: boolean) => void>();
  render(
    <AlertDialog defaultOpen onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogTitle>Delete track?</AlertDialogTitle>
        <AlertDialogDescription>This cannot be undone.</AlertDialogDescription>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction variant="destructive" onClick={onActionClick}>
          Delete
        </AlertDialogAction>
      </AlertDialogContent>
    </AlertDialog>,
    { wrapper: MotionProvider }
  );
  return { onOpenChange };
}

describe("AlertDialog", () => {
  it("renders named alertdialog and closes on Action or Cancel", async () => {
    const { onOpenChange } = renderAlert();
    expect(
      screen.getByRole("alertdialog", { name: "Delete track?" })
    ).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });
    expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything());
    await waitFor(() => expect(content()).toBeNull());

    cleanup();
    renderAlert();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    });
    await waitFor(() => expect(content()).toBeNull());
  });

  it("stays open when the action's onClick calls preventDefault", async () => {
    const { onOpenChange } = renderAlert((event) => event.preventDefault());

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(content()).not.toBeNull();
  });

  it("inherits keyboard-aware centering and dvh height cap from POPUP", () => {
    renderAlert();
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
