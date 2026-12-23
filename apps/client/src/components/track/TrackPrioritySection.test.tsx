import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

const refresh = mock();
mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

const toastError = mock();
mock.module("sonner", () => ({ toast: { error: toastError } }));

const { defineMutation } = await import("@/lib/mutation");
const patchEntityFields = mock(
  (_kind: string, _id: number, body: Record<string, unknown>) =>
    defineMutation(async () => body, ["route"])
);
mock.module("@/entities/mutations", () => ({ patchEntityFields }));

const { HIGH, LOW, SEEDED_SCALE } = await import("@/fields/priority-fixture");
const { ProjectProvider } = await import("@/hooks/use-project-role");
const { TrackPrioritySection } = await import("./TrackPrioritySection");

afterEach(() => {
  cleanup();
  refresh.mockClear();
  patchEntityFields.mockClear();
  toastError.mockClear();
});

const trigger = () => screen.getByRole("button");

async function openMenu() {
  await act(async () => {
    fireEvent.click(trigger());
  });
  return screen.findByRole("listbox");
}

describe("TrackPrioritySection", () => {
  it("offers the project's scale, bottom level first", async () => {
    render(
      <TrackPrioritySection trackId={9} level={LOW} levels={SEEDED_SCALE} />
    );

    const menu = await openMenu();
    expect(
      within(menu)
        .getAllByRole("option")
        .map((item) => item.textContent)
    ).toEqual(["None", "Low", "Medium", "High", "Urgent"]);
  });

  it("writes the picked level's id and skips writing when picking the current level", async () => {
    render(
      <TrackPrioritySection trackId={9} level={LOW} levels={SEEDED_SCALE} />
    );

    const sameMenu = await openMenu();
    await act(async () => {
      fireEvent.click(within(sameMenu).getByRole("option", { name: "Low" }));
    });
    expect(patchEntityFields).not.toHaveBeenCalled();

    const menu = await openMenu();
    await act(async () => {
      fireEvent.click(within(menu).getByRole("option", { name: "High" }));
    });

    expect(patchEntityFields).toHaveBeenCalledTimes(1);
    expect(patchEntityFields).toHaveBeenCalledWith("track", 9, {
      priorityId: HIGH.id,
    });
  });

  it("renders the badge read-only without a menu trigger for viewers", () => {
    render(
      <ProjectProvider project={{ id: 1, name: "P", role: "viewer" }}>
        <TrackPrioritySection trackId={9} level={HIGH} levels={SEEDED_SCALE} />
      </ProjectProvider>
    );

    expect(screen.getByText("High")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders the selected priority optimistically and reverts with a toast on error", async () => {
    let resolveMutation!: (value: Record<string, unknown>) => void;
    patchEntityFields.mockImplementationOnce(() =>
      defineMutation(
        () =>
          new Promise<Record<string, unknown>>((resolve) => {
            resolveMutation = resolve;
          }),
        ["route"]
      )
    );

    render(
      <TrackPrioritySection trackId={9} level={LOW} levels={SEEDED_SCALE} />
    );

    const menu = await openMenu();
    act(() => {
      fireEvent.click(within(menu).getByRole("option", { name: "High" }));
    });

    // Immediately reflects the picked priority while the mutation is in flight.
    expect(trigger().textContent).toBe("High");
    expect((trigger() as HTMLButtonElement).disabled).toBe(false);

    await act(async () => {
      resolveMutation({ error: "Permission denied" });
    });

    // Reverts to the server-provided level and shows an error toast.
    expect(trigger().textContent).toBe("Low");
    expect(toastError).toHaveBeenCalledWith(
      "Failed to update priority: Permission denied"
    );
    expect(refresh).not.toHaveBeenCalled();
  });
});
