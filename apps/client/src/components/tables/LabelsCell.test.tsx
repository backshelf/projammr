import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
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

    const pill = screen.getByRole("button", { name: "Show 2 more labels" });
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
});
