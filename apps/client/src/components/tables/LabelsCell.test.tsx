import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { Label, MemberRole } from "@workspace/api/api";

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: mock() }),
}));

// next/link updates state as it mounts, outside any act() the test can wrap.
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ href, ...props }: React.ComponentProps<"a">) => (
    <a href={href} {...props} />
  ),
}));

const { ProjectProvider } = await import("@/hooks/use-project-role");
const { LabelsCell } = await import("./LabelsCell");

afterEach(cleanup);

const LABELS = [
  // eslint-disable-next-line no-restricted-syntax -- a label's own colourHex, not a class name
  { id: 4, name: "Single", colourHex: "#d05a3c" },
  // eslint-disable-next-line no-restricted-syntax -- a label's own colourHex, not a class name
  { id: 7, name: "Demo", colourHex: "#3c7ad0" },
] as Label[];

const MANY_LABELS = [
  ...LABELS,
  // eslint-disable-next-line no-restricted-syntax -- a label's own colourHex, not a class name
  { id: 9, name: "Master", colourHex: "#2e8b57" },
  // eslint-disable-next-line no-restricted-syntax -- a label's own colourHex, not a class name
  { id: 12, name: "Remix", colourHex: "#8a4fff" },
] as Label[];

function renderCell(
  listHref?: string,
  role: MemberRole = "editor",
  labels: Label[] = LABELS
) {
  return render(
    <ProjectProvider project={{ id: 3, name: "Project", role }}>
      <LabelsCell
        entityType={"track"}
        entityId={9}
        labels={labels}
        projectLabels={labels}
        listHref={listHref}
      />
    </ProjectProvider>
  );
}

describe("LabelsCell", () => {
  it("links badges to the filtered list when listHref is provided, and renders plain text otherwise", () => {
    renderCell("/project/3/track/all");
    expect(
      screen.getByRole("link", { name: "Single" }).getAttribute("href")
    ).toBe("/project/3/track/all?label=4");

    cleanup();
    renderCell();
    expect(screen.getByText("Single")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Single" })).toBeNull();
  });

  it("offers editors the label picker with Manage labels, and hides the trigger from viewers", async () => {
    renderCell(undefined, "editor");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Edit labels" }));
    });
    expect(
      screen.getByRole("link", { name: "Manage labels" }).getAttribute("href")
    ).toBe("/settings/project/3/labels");

    cleanup();
    renderCell(undefined, "viewer");
    expect(screen.getByText("Single")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit labels" })).toBeNull();
  });

  it("collapses overflow badges into a +N popover with filtered links", async () => {
    renderCell("/project/3/track/all", "editor", MANY_LABELS);

    expect(screen.getByRole("link", { name: "Single" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Demo" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Master" })).toBeNull();

    const pill = screen.getByRole("button", { name: "Show all 4 labels" });
    await act(async () => {
      fireEvent.click(pill);
    });

    expect(
      screen.getByRole("link", { name: "Master" }).getAttribute("href")
    ).toBe("/project/3/track/all?label=9");
    expect(
      screen.getByRole("link", { name: "Remix" }).getAttribute("href")
    ).toBe("/project/3/track/all?label=12");
  });

  it("recovers saving state in finally on rejected label mutation and blocks Enter while saving", async () => {
    const mutations = await import("@/entities/mutations");
    const { spyOn } = await import("bun:test");
    let rejectSave!: (err: Error) => void;
    const spy = spyOn(mutations, "setEntityLabels").mockImplementation(
      () =>
        ({
          run: () =>
            new Promise((_resolve, reject) => {
              rejectSave = reject;
            }),
        }) as never
    );
    try {
      renderCell(undefined, "editor");
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Edit labels" }));
      });
      const input = screen.getByLabelText("Filter or create labels");
      fireEvent.change(input, { target: { value: "Ambient" } });
      fireEvent.keyDown(input, { key: "Enter" });
      // Second Enter while saving must not fire a duplicate request.
      fireEvent.change(input, { target: { value: "Second" } });
      fireEvent.keyDown(input, { key: "Enter" });
      expect(spy).toHaveBeenCalledTimes(1);

      await act(async () => {
        rejectSave(new Error("network"));
      });

      // After rejection, saving clears so another attempt is accepted.
      fireEvent.change(input, { target: { value: "Retry" } });
      fireEvent.keyDown(input, { key: "Enter" });
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });

  it("updates three labels optimistically without disabling picker items and coalesces rapid toggles", async () => {
    const mutations = await import("@/entities/mutations");
    const { spyOn } = await import("bun:test");
    const pendingResolvers: Array<(value: Label[]) => void> = [];
    const requestedInputs: Array<{ labelIds?: number[]; names?: string[] }> =
      [];

    const spy = spyOn(mutations, "setEntityLabels").mockImplementation(
      (_kind, _id, input) => {
        requestedInputs.push(input);
        return {
          invalidates: ["route-coalesced"],
          run: () =>
            new Promise<Label[]>((resolve) => {
              pendingResolvers.push(resolve);
            }),
        } as never;
      }
    );

    try {
      render(
        <ProjectProvider project={{ id: 3, name: "Project", role: "editor" }}>
          <LabelsCell
            entityType={"track"}
            entityId={9}
            labels={[]}
            projectLabels={MANY_LABELS}
          />
        </ProjectProvider>
      );

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Edit labels" }));
      });

      const singleOpt = screen.getByRole("option", { name: "Single" });
      const demoOpt = screen.getByRole("option", { name: "Demo" });
      const masterOpt = screen.getByRole("option", { name: "Master" });

      // Click three labels rapidly without awaiting between clicks.
      await act(async () => {
        fireEvent.click(singleOpt);
        fireEvent.click(demoOpt);
        fireEvent.click(masterOpt);
      });

      // All three options stay enabled and immediately show selected state.
      expect((singleOpt as HTMLButtonElement).disabled).toBe(false);
      expect((demoOpt as HTMLButtonElement).disabled).toBe(false);
      expect((masterOpt as HTMLButtonElement).disabled).toBe(false);
      expect(singleOpt.getAttribute("aria-selected")).toBe("true");
      expect(demoOpt.getAttribute("aria-selected")).toBe("true");
      expect(masterOpt.getAttribute("aria-selected")).toBe("true");

      // Badges render immediately (first 2 drawn, the rest behind the pill).
      expect(screen.getAllByText("Single").length).toBeGreaterThanOrEqual(2);
      expect(screen.getAllByText("Demo").length).toBeGreaterThanOrEqual(2);
      expect(
        screen.getByRole("button", { name: "Show all 3 labels" })
      ).toBeTruthy();

      // Only the first request is in flight so far; the next two are coalesced.
      expect(requestedInputs).toEqual([{ labelIds: [4] }]);

      await act(async () => {
        pendingResolvers[0]!([MANY_LABELS[0]!]);
      });

      // Second request carries all three selected label IDs in one write.
      expect(requestedInputs).toEqual([
        { labelIds: [4] },
        { labelIds: [4, 7, 9] },
      ]);

      await act(async () => {
        pendingResolvers[1]!([
          MANY_LABELS[0]!,
          MANY_LABELS[1]!,
          MANY_LABELS[2]!,
        ]);
      });

      // Selection persists after transition completes even before route refresh.
      expect(singleOpt.getAttribute("aria-selected")).toBe("true");
      expect(demoOpt.getAttribute("aria-selected")).toBe("true");
      expect(masterOpt.getAttribute("aria-selected")).toBe("true");
    } finally {
      spy.mockRestore();
    }
  });

  it("reverts optimistic label toggle and toasts on ActionError", async () => {
    const mutations = await import("@/entities/mutations");
    const sonner = await import("sonner");
    const { spyOn } = await import("bun:test");
    let resolveSave!: (value: { error: string }) => void;

    const toastSpy = spyOn(sonner.toast, "error").mockImplementation(
      () => "" as never
    );
    const spy = spyOn(mutations, "setEntityLabels").mockImplementation(
      () =>
        ({
          invalidates: ["route-coalesced"],
          run: () =>
            new Promise((resolve) => {
              resolveSave = resolve;
            }),
        }) as never
    );

    try {
      render(
        <ProjectProvider project={{ id: 3, name: "Project", role: "editor" }}>
          <LabelsCell
            entityType={"track"}
            entityId={9}
            labels={[]}
            projectLabels={LABELS}
          />
        </ProjectProvider>
      );

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Edit labels" }));
      });

      const singleOpt = screen.getByRole("option", { name: "Single" });
      await act(async () => {
        fireEvent.click(singleOpt);
      });

      expect(singleOpt.getAttribute("aria-selected")).toBe("true");

      await act(async () => {
        resolveSave({ error: "Permission denied" });
      });

      await waitFor(() => {
        expect(singleOpt.getAttribute("aria-selected")).toBe("false");
      });
      expect(toastSpy).toHaveBeenCalledWith(
        "Failed to update labels: Permission denied"
      );
    } finally {
      spy.mockRestore();
      toastSpy.mockRestore();
    }
  });

  for (const first of ["create", "toggle"] as const) {
    it(`keeps both labels when a ${first} is still saving as the other is made`, async () => {
      const mutations = await import("@/entities/mutations");
      const { spyOn } = await import("bun:test");
      // eslint-disable-next-line no-restricted-syntax -- a label's own colourHex, not a class name
      const created = { id: 50, name: "Fresh", colourHex: "#aa3355" } as Label;
      const requests: Array<{ labelIds?: number[]; names?: string[] }> = [];
      const pending: Array<() => void> = [];
      // Replaces the whole set on every write, as the server does.
      let stored: Label[] = [];
      const spy = spyOn(mutations, "setEntityLabels").mockImplementation(
        (_kind, _id, input) =>
          ({
            invalidates: ["route-coalesced"],
            run: () =>
              new Promise<Label[]>((resolve) => {
                requests.push(input);
                pending.push(() => {
                  stored = [...LABELS, created].filter(
                    (label) =>
                      input.labelIds?.includes(label.id) ||
                      input.names?.includes(label.name)
                  );
                  resolve(stored);
                });
              }),
          }) as never
      );

      try {
        render(
          <ProjectProvider project={{ id: 3, name: "Project", role: "editor" }}>
            <LabelsCell
              entityType={"track"}
              entityId={9}
              labels={[]}
              projectLabels={LABELS}
            />
          </ProjectProvider>
        );
        await act(async () => {
          fireEvent.click(screen.getByRole("button", { name: "Edit labels" }));
        });

        const steps = {
          toggle: async () => {
            await act(async () => {
              fireEvent.click(screen.getByRole("option", { name: "Single" }));
            });
          },
          create: async () => {
            const input = screen.getByLabelText("Filter or create labels");
            await act(async () => {
              fireEvent.change(input, { target: { value: "Fresh" } });
            });
            await act(async () => {
              fireEvent.keyDown(input, { key: "Enter" });
            });
          },
        };
        await steps[first]();
        await steps[first === "create" ? "toggle" : "create"]();

        // Only one write is out at a time.
        expect(requests).toHaveLength(1);
        await act(async () => pending[0]!());
        expect(requests).toHaveLength(2);
        expect(screen.getAllByText("Single").length).toBeGreaterThanOrEqual(2);
        await act(async () => pending[1]!());

        expect(stored.map((label) => label.name)).toEqual(["Single", "Fresh"]);
        expect(screen.getByText("Fresh")).toBeTruthy();
        expect(screen.getAllByText("Single").length).toBeGreaterThanOrEqual(2);
      } finally {
        spy.mockRestore();
      }
    });
  }
});
