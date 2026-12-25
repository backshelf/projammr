import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

const clientGetMyProjectsMock = mock(async () => [
  { id: 1, name: "Current Project", role: "owner" },
  { id: 2, name: "Target Project", role: "editor" },
]);
const clientPreviewMoveMock = mock();

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: mock() }),
}));
mock.module("@/lib/client-api", () => ({
  clientGetMyProjects: clientGetMyProjectsMock,
  clientPreviewMove: clientPreviewMoveMock,
}));
mock.module("sonner", () => ({
  toast: { success: mock(), error: mock() },
}));

const { MoveToProjectDialog } = await import("./MoveToProjectDialog");

beforeEach(() => {
  clientGetMyProjectsMock.mockClear();
  clientPreviewMoveMock.mockReset();
});

afterEach(cleanup);

describe("MoveToProjectDialog", () => {
  it("recovers from rejected preview and rejected move calls without locking the dialog", async () => {
    clientPreviewMoveMock.mockRejectedValueOnce(new Error("preview down"));
    const onBulkMove = mock(async () => {
      throw new Error("move down");
    });
    const onOpenChange = mock();
    const onMoved = mock();

    render(
      <MotionProvider>
        <MoveToProjectDialog
          open={true}
          onOpenChange={onOpenChange}
          entityKind="track"
          entityLabel="track"
          currentProjectId={1}
          target={{ selection: { ids: [10, 11] }, count: 2 }}
          onBulkMove={onBulkMove}
          onMoved={onMoved}
        />
      </MotionProvider>
    );

    const trigger = await screen.findByRole("combobox");
    await act(async () => {
      fireEvent.click(trigger);
    });
    const option = await screen.findByRole("option", {
      name: "Target Project",
    });
    await act(async () => {
      fireEvent.click(option);
    });

    // Even though preview rejected, Move button unlocks instead of staying stuck in checking state.
    const moveButton = screen.getByRole("button", {
      name: "Move",
    }) as HTMLButtonElement;
    await waitFor(() => {
      expect(moveButton.disabled).toBe(false);
    });

    // Clicking Move with a rejecting onBulkMove clears `moving` in finally so Cancel/Move remain usable.
    await act(async () => {
      fireEvent.click(moveButton);
    });
    expect(onBulkMove).toHaveBeenCalledTimes(1);
    expect(moveButton.disabled).toBe(false);
    const closeButton = screen
      .getAllByRole("button", { name: "Close" })
      .at(-1) as HTMLButtonElement;
    expect(closeButton.disabled).toBe(false);
    fireEvent.click(closeButton);
    expect(onOpenChange).toHaveBeenCalled();
    expect(onOpenChange.mock.calls[0]?.[0]).toBe(false);
  });

  it("renders InlineLoadError on ActionError and recovers on Try again", async () => {
    clientGetMyProjectsMock
      .mockResolvedValueOnce({ error: "Could not fetch projects." } as never)
      .mockResolvedValueOnce([
        { id: 1, name: "Current Project", role: "owner" },
        { id: 2, name: "Target Project", role: "editor" },
      ]);

    render(
      <MotionProvider>
        <MoveToProjectDialog
          open={true}
          onOpenChange={() => {}}
          entityKind="track"
          entityLabel="track"
          currentProjectId={1}
          target={{ id: 10, name: "Kick" }}
          onMoved={() => {}}
        />
      </MotionProvider>
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Could not fetch projects.");
    expect(screen.getByText("Could not load projects")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
    expect(screen.getByText("Choose a project")).toBeTruthy();
    expect(clientGetMyProjectsMock).toHaveBeenCalledTimes(2);
  });

  it("clears stale error immediately on reopen and shows Loading projects… while refetching", async () => {
    let resolveSecond!: (
      value: { id: number; name: string; role: string }[]
    ) => void;
    clientGetMyProjectsMock
      .mockRejectedValueOnce(new Error("Network down"))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          })
      );

    const view = render(
      <MotionProvider>
        <MoveToProjectDialog
          open={true}
          onOpenChange={() => {}}
          entityKind="track"
          entityLabel="track"
          currentProjectId={1}
          target={{ id: 10, name: "Kick" }}
          onMoved={() => {}}
        />
      </MotionProvider>
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Network down");

    view.rerender(
      <MotionProvider>
        <MoveToProjectDialog
          open={false}
          onOpenChange={() => {}}
          entityKind="track"
          entityLabel="track"
          currentProjectId={1}
          target={{ id: 10, name: "Kick" }}
          onMoved={() => {}}
        />
      </MotionProvider>
    );

    view.rerender(
      <MotionProvider>
        <MoveToProjectDialog
          open={true}
          onOpenChange={() => {}}
          entityKind="track"
          entityLabel="track"
          currentProjectId={1}
          target={{ id: 10, name: "Kick" }}
          onMoved={() => {}}
        />
      </MotionProvider>
    );

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Loading projects…")).toBeTruthy();

    await act(async () => {
      resolveSecond([
        { id: 1, name: "Current Project", role: "owner" },
        { id: 2, name: "Target Project", role: "editor" },
      ]);
    });

    await waitFor(() => {
      expect(screen.getByText("Choose a project")).toBeTruthy();
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
