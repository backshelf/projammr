import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { LabelUsage } from "@workspace/api/api";

const deleteLabel = mock(async () => ({ ok: true as const }));
const createLabel = mock<
  (
    projectId: number,
    data: { name: string; colourHex?: string }
  ) => Promise<{ ok: true }>
>(async () => ({ ok: true }));

mock.module("@/actions/labels", () => ({
  createLabel,
  updateLabel: mock(),
  deleteLabel,
}));

let mayEdit = true;
mock.module("@/hooks/use-project-role", () => ({
  useProjectRole: () => ({
    role: mayEdit ? "editor" : "viewer",
    can: () => mayEdit,
  }),
}));

mock.module("sonner", () => ({ toast: { success: mock(), error: mock() } }));

const { SettingsLabels } = await import("./SettingsLabels");

mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ href, ...props }: React.ComponentProps<"a">) => (
    <a href={href} {...props} />
  ),
}));

const label = (
  id: number,
  name: string,
  counts: LabelUsage["counts"] = { tracks: 0, collections: 0, sessions: 0 }
): LabelUsage => ({
  id,
  name,
  // eslint-disable-next-line no-restricted-syntax -- a label's colour is a hex value in the payload
  colourHex: "#94A3B8",
  projectId: 7,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  counts,
});

const labels = [label(1, "needs vocals"), label(2, "mix ready")];

afterEach(() => {
  cleanup();
  deleteLabel.mockClear();
  createLabel.mockClear();
  mayEdit = true;
});

describe("SettingsLabels", () => {
  it("says what uses each label, and opens the tracks that do", async () => {
    await act(async () => {
      render(
        <SettingsLabels
          projectId={7}
          labels={[
            label(1, "needs vocals", {
              tracks: 4,
              collections: 1,
              sessions: 0,
            }),
            label(2, "mix ready"),
          ]}
        />
      );
    });

    const [used, unused] = screen.getAllByRole("listitem");
    expect(used?.textContent).toContain("Used on 4 tracks, 1 collection");
    expect(
      screen.getByRole("link", { name: "4 tracks" }).getAttribute("href")
    ).toBe("/project/7/track/all?label=1&archived=include");
    expect(unused?.textContent).toContain("Not used yet");
  });

  it("shows a viewer the labels and nothing to change them with", async () => {
    mayEdit = false;
    await act(async () => {
      render(<SettingsLabels projectId={7} labels={labels} />);
    });

    expect(screen.getByText("needs vocals")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add label" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Delete / })).toBeNull();
  });

  it("asks before deleting and says where the label comes off", async () => {
    await act(async () => {
      render(<SettingsLabels projectId={7} labels={labels} />);
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Delete needs vocals" })
    );
    expect(deleteLabel).not.toHaveBeenCalled();
    expect(
      screen.getByText(/comes off every track, collection and session/)
    ).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete label" }));
    });
    expect(deleteLabel).toHaveBeenCalledWith(7, 1);
  });

  it("opens edit inline, closes on cancel or Escape, and returns focus to the opener", async () => {
    await act(async () => {
      render(<SettingsLabels projectId={7} labels={labels} />);
    });

    fireEvent.click(screen.getByRole("button", { name: "Edit mix ready" }));
    expect(screen.getByRole("form", { name: "Edit mix ready" })).toBeTruthy();
    expect(screen.getByLabelText("Name")).toHaveProperty("value", "mix ready");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    });
    expect(screen.queryByRole("form")).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Edit mix ready" })
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit mix ready" }));
    fireEvent.keyDown(screen.getByLabelText("Name"), { key: "Escape" });
    expect(screen.queryByRole("form")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Add label" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Add label" })
    );
  });

  it("opens the add form in place at the top of the list and saves through createLabel", async () => {
    await act(async () => {
      render(<SettingsLabels projectId={7} labels={labels} />);
    });

    fireEvent.click(screen.getByRole("button", { name: "Add label" }));
    const form = screen.getByRole("form", { name: "Add label" });
    expect(form).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "live set" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(createLabel).toHaveBeenCalledWith(7, {
      name: "live set",
      colourHex: expect.stringMatching(/^#\w{6}$/),
    });
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("keeps the add form open and says why when the name is empty", async () => {
    await act(async () => {
      render(<SettingsLabels projectId={7} labels={labels} />);
    });

    fireEvent.click(screen.getByRole("button", { name: "Add label" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(screen.getByRole("alert").textContent).toBe("Name is required");
    expect(createLabel).not.toHaveBeenCalled();
  });
});
