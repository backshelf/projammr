import type { ActionError, MyProject } from "@workspace/api/api";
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

const clientGetMyProjectsMock =
  mock<() => Promise<MyProject[] | ActionError>>();
const getTrackSummariesMock = mock(async () => []);
const linkNoteMock = mock(async () => ({}));
const toastErrorMock = mock();
const toastSuccessMock = mock();

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: mock() }),
}));
mock.module("@/lib/client-api", () => ({
  clientGetMyProjects: clientGetMyProjectsMock,
}));
mock.module("@/actions/tracks", () => ({
  getTrackSummaries: getTrackSummariesMock,
}));
mock.module("@/actions/notes", () => ({
  linkNote: linkNoteMock,
}));
mock.module("sonner", () => ({
  toast: { error: toastErrorMock, success: toastSuccessMock },
}));

const { LinkNoteDialog } = await import("./LinkNoteDialog");

beforeEach(() => {
  clientGetMyProjectsMock.mockReset();
  getTrackSummariesMock.mockClear();
  linkNoteMock.mockClear();
  toastErrorMock.mockClear();
  toastSuccessMock.mockClear();
});

afterEach(cleanup);

const renderDialog = (open = true) =>
  render(
    <MotionProvider>
      <LinkNoteDialog open={open} onOpenChange={() => {}} noteId={42} />
    </MotionProvider>
  );

describe("LinkNoteDialog project loading", () => {
  it("shows failed placeholder and InlineLoadError on ActionError without firing a duplicate toast, then recovers on Try again", async () => {
    clientGetMyProjectsMock
      .mockResolvedValueOnce({ error: "Projects unavailable." })
      .mockResolvedValueOnce([
        { id: 7, name: "Midnight Tape", role: "owner" } as MyProject,
      ]);

    renderDialog(true);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Projects unavailable.");
    expect(screen.queryByText("Loading projects…")).toBeNull();
    expect(screen.getByText("Could not load projects")).toBeTruthy();

    const trigger = screen.getByRole("combobox") as HTMLButtonElement;
    expect(trigger.disabled).toBe(true);
    expect(toastErrorMock).toHaveBeenCalledTimes(0);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
      expect(trigger.disabled).toBe(false);
    });
    expect(screen.getByText("Choose a project")).toBeTruthy();
    expect(clientGetMyProjectsMock).toHaveBeenCalledTimes(2);
  });

  it("handles rejected project fetch and unlocks selector after retry", async () => {
    clientGetMyProjectsMock
      .mockRejectedValueOnce(new Error("Network offline"))
      .mockResolvedValueOnce([
        { id: 9, name: "Studio B", role: "editor" } as MyProject,
      ]);

    renderDialog(true);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Network offline");
    expect(screen.queryByText("Loading projects…")).toBeNull();
    expect(toastErrorMock).toHaveBeenCalledTimes(0);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    const trigger = screen.getByRole("combobox") as HTMLButtonElement;
    await waitFor(() => {
      expect(trigger.disabled).toBe(false);
    });

    await act(async () => {
      fireEvent.click(trigger);
    });
    expect(
      await screen.findByRole("option", { name: "Studio B" })
    ).toBeTruthy();
  });
});
