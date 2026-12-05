import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { MotionProvider } from "@workspace/ui/components/motion-provider";

const patchField = mock(async () => ({}) as unknown);
mock.module("@/actions/patch-field", () => ({ patchField }));

const { LinkFormDialog } = await import("./LinkFormDialog");

beforeEach(() => {
  patchField.mockReset();
  patchField.mockResolvedValue({});
});

afterEach(cleanup);

describe("LinkFormDialog", () => {
  it("sets noValidate so bare domains reach normaliseUrl and save with https://", async () => {
    render(
      <MotionProvider>
        <LinkFormDialog projectId={4} links={[]}>
          <button type="button">Add link</button>
        </LinkFormDialog>
      </MotionProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add link" }));
    });

    const nameInput = await screen.findByLabelText("Name");
    const urlInput = screen.getByLabelText("URL");
    const form = nameInput.closest("form");
    expect(form?.noValidate).toBe(true);

    fireEvent.change(nameInput, { target: { value: "Bandcamp" } });
    fireEvent.change(urlInput, { target: { value: "bandcamp.com/album" } });

    await act(async () => {
      fireEvent.submit(form!);
    });

    expect(patchField).toHaveBeenCalledWith("project", 4, "links", [
      { name: "Bandcamp", url: "https://bandcamp.com/album" },
    ]);
  });

  it("ignores synchronous double-submit while the first save is in flight", async () => {
    let resolveSave!: (value: unknown) => void;
    patchField.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        })
    );

    render(
      <MotionProvider>
        <LinkFormDialog projectId={4} links={[]}>
          <button type="button">Add link</button>
        </LinkFormDialog>
      </MotionProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add link" }));
    });

    const nameInput = await screen.findByLabelText("Name");
    const urlInput = screen.getByLabelText("URL");
    const form = nameInput.closest("form")!;

    fireEvent.change(nameInput, { target: { value: "Bandcamp" } });
    fireEvent.change(urlInput, { target: { value: "bandcamp.com/album" } });

    fireEvent.submit(form);
    fireEvent.submit(form);

    expect(patchField).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSave({});
      await Promise.resolve();
    });
  });
});
