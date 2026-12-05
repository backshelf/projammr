import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { ModalScopeProvider, type ModalSurface } from "../lib/modal-scope";
import { ConfirmDeleteDialog } from "./confirm-delete-dialog";

afterEach(cleanup);

describe("ConfirmDeleteDialog", () => {
  it("gates Delete on exact confirmText match and enables immediately without confirmText", async () => {
    const onConfirm = mock<() => void>();
    render(
      <ConfirmDeleteDialog
        open
        onOpenChange={() => {}}
        title="Delete My Project?"
        confirmText="My Project"
        onConfirm={onConfirm}
      />
    );

    const confirmButton = screen.getByRole("button", {
      name: "Delete",
    }) as HTMLButtonElement;
    const input = screen.getByLabelText("Type My Project to confirm");

    expect(confirmButton.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "My Proj" } });
    expect(confirmButton.disabled).toBe(true);

    fireEvent.change(input, { target: { value: "My Project" } });
    expect(confirmButton.disabled).toBe(false);
    await act(async () => {
      fireEvent.click(confirmButton);
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);

    cleanup();
    render(
      <ConfirmDeleteDialog
        open
        onOpenChange={() => {}}
        title="Delete comment?"
        onConfirm={() => {}}
      />
    );
    expect(
      (screen.getByRole("button", { name: "Delete" }) as HTMLButtonElement)
        .disabled
    ).toBe(false);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("exposes confirm to ModalScopeProvider only while Delete is enabled", async () => {
    const surfaces: ModalSurface[] = [];
    const onConfirm = mock<() => void>();
    render(
      <ModalScopeProvider
        push={(surface) => {
          surfaces.push(surface);
          return () => {};
        }}
      >
        <ConfirmDeleteDialog
          open
          onOpenChange={() => {}}
          title="Delete My Project?"
          confirmText="My Project"
          onConfirm={onConfirm}
        />
      </ModalScopeProvider>
    );

    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]!.confirm).toBeUndefined();

    fireEvent.change(screen.getByLabelText("Type My Project to confirm"), {
      target: { value: "My Project" },
    });
    expect(surfaces[0]!.confirm).toBeDefined();

    await act(async () => {
      surfaces[0]!.confirm?.();
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("renders custom children between description and action buttons", () => {
    render(
      <ConfirmDeleteDialog
        open
        onOpenChange={() => {}}
        title="Delete High?"
        description="3 tracks use High."
        onConfirm={() => {}}
      >
        <p>Move them to None</p>
      </ConfirmDeleteDialog>
    );

    const description = screen.getByText("3 tracks use High.");
    const content = screen.getByText("Move them to None");
    const confirmButton = screen.getByRole("button", { name: "Delete" });

    expect(
      description.compareDocumentPosition(content) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      content.compareDocumentPosition(confirmButton) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("blocks synchronous double-submit and catches rejected onConfirm without closing", async () => {
    let resolveConfirm!: () => void;
    const onConfirm = mock(
      () =>
        new Promise<void>((resolve) => {
          resolveConfirm = resolve;
        })
    );
    const onOpenChange = mock<(open: boolean) => void>();

    render(
      <ConfirmDeleteDialog
        open
        onOpenChange={onOpenChange}
        title="Delete item?"
        onConfirm={onConfirm}
      />
    );

    const button = screen.getByRole("button", { name: "Delete" });
    // Fire two clicks synchronously in the same tick before React commits pending=true.
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveConfirm();
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    cleanup();

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const failingConfirm = mock(async () => {
        throw new Error("Delete failed");
      });
      const onOpenChangeFail = mock<(open: boolean) => void>();
      render(
        <ConfirmDeleteDialog
          open
          onOpenChange={onOpenChangeFail}
          title="Delete item?"
          onConfirm={failingConfirm}
        />
      );
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Delete" }));
      });
      expect(unhandled).toEqual([]);
      expect(onOpenChangeFail).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
