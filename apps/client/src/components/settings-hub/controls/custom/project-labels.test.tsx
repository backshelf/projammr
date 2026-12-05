import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { Label } from "@workspace/api/api";

type Result = Label[] | { error: string };
const getLabels = mock<(projectId: number) => Promise<Result>>();
mock.module("@/actions/labels", () => ({ getLabels }));

const { SettingsProvider } = await import("@/lib/settings/provider");
const { effectiveSettings } = await import("@/lib/settings/effective");
const { HubRowsProvider } = await import("../../hub-rows");
const { ProjectLabelsControl } = await import("./project-labels");

function mount(value: number[], projectId: number | null = 3) {
  const onChange = mock<(value: unknown) => void>();
  render(
    <SettingsProvider initial={effectiveSettings({}, "v1")}>
      <HubRowsProvider initial={{}} projectId={projectId} userId="u1">
        <span id="labels-label">Default labels</span>
        <ProjectLabelsControl
          definition={{} as never}
          value={value}
          onChange={onChange}
          disabled={false}
          id="labels"
        />
      </HubRowsProvider>
    </SettingsProvider>
  );
  return onChange;
}

const label = (id: number, name: string): Label => ({
  id,
  name,
  // eslint-disable-next-line no-restricted-syntax -- a label's own colourHex, not a class name
  colourHex: "#336699",
  projectId: 3,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
});

/** Lets the fetch settle. */
const settle = () => act(async () => {});

beforeEach(() => {
  getLabels.mockReset();
});

afterEach(cleanup);

describe("ProjectLabelsControl", () => {
  it("fetches the project's labels and toggling a pill preserves existing selection", async () => {
    getLabels.mockResolvedValue([label(1, "Vocal"), label(2, "Mix")]);
    const onChange = mount([2]);
    expect(getLabels).toHaveBeenCalledWith(3);
    await settle();

    fireEvent.click(screen.getByRole("button", { name: "Vocal" }));

    expect(onChange).toHaveBeenCalledWith([1, 2]);
  });

  it("lists a deleted label's id on its own, with a way to remove it", async () => {
    getLabels.mockResolvedValue([label(1, "Vocal")]);
    const onChange = mount([1, 9]);
    await settle();

    expect(screen.getByText("Label no longer exists")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove the label" }));

    expect(onChange).toHaveBeenCalledWith([1]);
  });

  it("reports a load failure without falsely claiming chosen labels no longer exist", async () => {
    getLabels.mockResolvedValue({ error: "Failed to fetch labels" });
    mount([1, 2]);
    // While still in flight, do not flash stale warnings.
    expect(screen.queryByText("Label no longer exists")).toBeNull();
    await settle();

    expect(screen.getByText("Failed to fetch labels")).toBeTruthy();
    expect(screen.queryByText("Label no longer exists")).toBeNull();
  });

  it("does not fetch when no project is active", () => {
    mount([], null);

    expect(getLabels).not.toHaveBeenCalled();
  });
});
