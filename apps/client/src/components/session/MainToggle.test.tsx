import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

const setSessionMainMock = mock();
mock.module("@/actions/sessions", () => ({
  setSessionMain: setSessionMainMock,
}));

const toastError = mock();
mock.module("sonner", () => ({
  toast: { error: toastError, success: mock() },
}));

const { default: MainToggle } = await import("./MainToggle");

afterEach(() => {
  cleanup();
  setSessionMainMock.mockReset();
  toastError.mockClear();
});

describe("MainToggle pending guard", () => {
  it("prevents duplicate requests while in flight and toasts action errors", async () => {
    let resolveMain!: (value: unknown) => void;
    setSessionMainMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveMain = resolve;
        })
    );

    render(<MainToggle sessionId={12} isMain={false} canEdit />);
    const btn = screen.getByRole("button", { name: "Main session" });

    fireEvent.click(btn);
    fireEvent.click(btn);

    expect(setSessionMainMock).toHaveBeenCalledTimes(1);
    expect(setSessionMainMock).toHaveBeenCalledWith(12, true);

    await act(async () => {
      resolveMain({ error: "Permission denied", status: 403 });
    });

    expect(toastError).toHaveBeenCalledWith(
      "Failed to update: Permission denied"
    );
  });
});
