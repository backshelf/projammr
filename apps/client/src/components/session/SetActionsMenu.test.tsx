import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, mock } from "bun:test";

const replace = mock();
const push = mock();
const refresh = mock();
mock.module("next/navigation", () => ({
  useRouter: () => ({ push, replace, refresh }),
}));
const patch = mock<(...args: unknown[]) => Promise<{ id: number }>>(
  async () => ({ id: 41 })
);
const remove = mock(async () => ({ ok: true }));
mock.module("@/entities/api", () => ({
  ENTITY_API: { session: { patch, remove } },
}));
mock.module("@/components/product-linking/pickers", () => ({
  TrackPickerForSession: () => <p>Pick a track</p>,
}));
mock.module("sonner", () => ({
  toast: Object.assign(mock(), {
    error: mock(),
    success: mock(),
    dismiss: mock(),
  }),
}));

const { SetActionsMenu } = await import("./SetActionsMenu");

const SET = { id: 41, name: "Halogen 2", trackId: 7, main: true };

const choose = async (item: string) => {
  fireEvent.click(screen.getByRole("button", { name: "Set actions" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
};

beforeEach(() => {
  for (const spy of [replace, push, refresh, patch, remove]) spy.mockClear();
});
afterEach(cleanup);

it("goes to the set's own address when its page unlinks it from the track in the address", async () => {
  render(<SetActionsMenu set={SET} homeHref="/project/5/session/41" />);
  await choose("Unlink from this track");
  await waitFor(() =>
    expect(replace).toHaveBeenCalledWith("/project/5/session/41")
  );
  expect(patch.mock.calls[0]!.slice(1)).toEqual([
    41,
    { trackId: null, main: false },
  ]);
  expect(refresh).not.toHaveBeenCalled();
});

it("moves a set to another track in one step", async () => {
  render(<SetActionsMenu set={SET} />);
  await choose("Move to another track…");
  expect(await screen.findByText("Pick a track")).toBeTruthy();
  expect(
    screen.getByRole("heading", { name: 'Move "Halogen 2" to another track' })
  ).toBeTruthy();
});

it("leaves the page of a set it deletes", async () => {
  render(<SetActionsMenu set={SET} deletedHref="/project/5/track/7" />);
  await choose("Delete set");
  fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
  await waitFor(() => expect(push).toHaveBeenCalledWith("/project/5/track/7"));
  expect(remove).toHaveBeenCalledTimes(1);
});
