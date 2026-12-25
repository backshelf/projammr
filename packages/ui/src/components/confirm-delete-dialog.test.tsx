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

  it("renders confirmText in literal-case monospace and sets it as the input placeholder", () => {
    render(
      <ConfirmDeleteDialog
        open
        onOpenChange={() => {}}
        title="Delete Midnight Tape?"
        confirmText="Midnight Tape"
        onConfirm={() => {}}
      />
    );

    const input = screen.getByLabelText(
      "Type Midnight Tape to confirm"
    ) as HTMLInputElement;
    expect(input.placeholder).toBe("Midnight Tape");

    const literalSpan = screen.getByText("Midnight Tape");
    expect(literalSpan.tagName).toBe("SPAN");
    expect(literalSpan.className).toContain("normal-case");
    expect(literalSpan.className).toContain("font-mono");
    expect(literalSpan.className).toContain("tracking-normal");
    expect(literalSpan.className).toContain("text-ink");
  });

  it("shows an inline case-sensitivity mismatch hint wired with aria-invalid and aria-describedby", () => {
    render(
      <ConfirmDeleteDialog
        open
        onOpenChange={() => {}}
        title="Delete Midnight Tape?"
        confirmText="Midnight Tape"
        onConfirm={() => {}}
      />
    );

    const input = screen.getByLabelText(
      "Type Midnight Tape to confirm"
    ) as HTMLInputElement;
    const confirmButton = screen.getByRole("button", {
      name: "Delete",
    }) as HTMLButtonElement;

    // Blank input does not show a mismatch error yet.
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(input.getAttribute("aria-describedby")).toBeNull();
    expect(
      screen.queryByText("Must match Midnight Tape exactly (case-sensitive).")
    ).toBeNull();

    // Case-only mismatch shows the hint and marks the input invalid.
    fireEvent.change(input, { target: { value: "MIDNIGHT TAPE" } });
    const hint = screen.getByText(
      "Must match Midnight Tape exactly (case-sensitive)."
    );
    expect(hint.id).toBeTruthy();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toContain(hint.id);
    expect(confirmButton.disabled).toBe(true);

    // Exact match clears the hint and enables Delete.
    fireEvent.change(input, { target: { value: "Midnight Tape" } });
    expect(
      screen.queryByText("Must match Midnight Tape exactly (case-sensitive).")
    ).toBeNull();
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(confirmButton.disabled).toBe(false);
  });

  it("shows a spinner and pending label while onConfirm is in flight", async () => {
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
        title="Delete Midnight Tape?"
        onConfirm={onConfirm}
      />
    );

    const button = screen.getByRole("button", {
      name: "Delete",
    }) as HTMLButtonElement;
    fireEvent.click(button);

    const pendingButton = screen.getByRole("button", {
      name: "Deleting…",
    }) as HTMLButtonElement;
    expect(pendingButton.disabled).toBe(true);
    expect(pendingButton.getAttribute("aria-busy")).toBe("true");
    const spinner = pendingButton.querySelector('[data-slot="spinner"]');
    expect(spinner).not.toBeNull();
    expect(spinner?.getAttribute("aria-hidden")).toBe("true");

    await act(async () => {
      resolveConfirm();
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("displays rejected onConfirm errors inline in role=alert and resets on edit, retry, and reopen", async () => {
    let shouldFail: "error" | "non-error" | "ok" = "error";
    const onConfirm = mock(async () => {
      if (shouldFail === "error") {
        throw new Error("Server rejected deletion");
      }
      if (shouldFail === "non-error") {
        throw "unexpected failure";
      }
    });
    const onOpenChange = mock<(open: boolean) => void>();

    const { rerender } = render(
      <ConfirmDeleteDialog
        open
        onOpenChange={onOpenChange}
        title="Delete Midnight Tape?"
        confirmText="Midnight Tape"
        onConfirm={onConfirm}
      />
    );

    const input = screen.getByLabelText("Type Midnight Tape to confirm");
    fireEvent.change(input, { target: { value: "Midnight Tape" } });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });
    expect(screen.getByRole("alert").textContent).toBe(
      "Server rejected deletion"
    );
    expect(onOpenChange).not.toHaveBeenCalled();

    // Editing the input clears the inline error.
    fireEvent.change(input, { target: { value: "Midnight Tap" } });
    expect(screen.queryByRole("alert")).toBeNull();

    // Non-Error rejection falls back to a plain inline message.
    shouldFail = "non-error";
    fireEvent.change(input, { target: { value: "Midnight Tape" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });
    expect(screen.getByRole("alert").textContent).toBe(
      "Could not complete deletion. Try again."
    );

    // Closing and reopening clears both typed text and error state.
    rerender(
      <ConfirmDeleteDialog
        open={false}
        onOpenChange={onOpenChange}
        title="Delete Midnight Tape?"
        confirmText="Midnight Tape"
        onConfirm={onConfirm}
      />
    );
    rerender(
      <ConfirmDeleteDialog
        open
        onOpenChange={onOpenChange}
        title="Delete Midnight Tape?"
        confirmText="Midnight Tape"
        onConfirm={onConfirm}
      />
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      (
        screen.getByLabelText(
          "Type Midnight Tape to confirm"
        ) as HTMLInputElement
      ).value
    ).toBe("");

    // Retrying clears any previous error on success.
    shouldFail = "error";
    fireEvent.change(screen.getByLabelText("Type Midnight Tape to confirm"), {
      target: { value: "Midnight Tape" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });
    expect(screen.getByRole("alert").textContent).toBe(
      "Server rejected deletion"
    );

    shouldFail = "ok";
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
