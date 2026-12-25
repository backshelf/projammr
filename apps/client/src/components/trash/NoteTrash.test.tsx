import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import { afterEach, describe, expect, it, mock } from "bun:test";

const restoreNote = mock();
const purgeNote = mock();
mock.module("@/actions/notes", () => ({ restoreNote, purgeNote }));
const toast = { success: mock(), error: mock() };
mock.module("sonner", () => ({ toast }));

const { NoteTrash } = await import("./NoteTrash");
const { noteTrashRows } = await import("./trash-row");

const DAY = 86_400_000;
const note = (id: number, title: string, wasLyrics = false) => ({
  id,
  title,
  preview: `${title} opening line`,
  wasLyrics,
  trashedAt: new Date(Date.now() - DAY).toISOString(),
  expiresAt: new Date(Date.now() + DAY / 2).toISOString(),
});
const rows = noteTrashRows(
  [note(1, "Verse", true), note(2, "")],
  defaultFormatters("UTC")
);

afterEach(() => {
  cleanup();
  for (const fn of [restoreNote, purgeNote, toast.success, toast.error]) {
    fn.mockReset();
  }
});

const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

describe("NoteTrash", () => {
  it("marks lyrics and the last day, and restores one note by its title", async () => {
    restoreNote.mockResolvedValueOnce({ linkLost: false });
    render(<NoteTrash rows={rows} />);
    expect(screen.getByText(/^Lyrics · .* · Goes today · Verse/)).toBeTruthy();

    await press("Restore Verse");
    expect(restoreNote).toHaveBeenCalledWith(1);
    expect(toast.success.mock.lastCall![0]).toBe("Restored “Verse”");
  });

  it("restores all, and stops at the first refusal saying how far it got", async () => {
    restoreNote
      .mockResolvedValueOnce({ linkLost: false })
      .mockResolvedValueOnce({ error: "Offline" });
    render(<NoteTrash rows={rows} />);
    await press("Restore all");
    expect(restoreNote.mock.calls).toEqual([[1], [2]]);
    expect(toast.error).toHaveBeenCalledWith("Restored 1 note, then: Offline");
  });

  it("deletes a note for good after its confirm", async () => {
    purgeNote.mockResolvedValueOnce({ success: true });
    render(<NoteTrash rows={rows} />);
    await press("Delete for good: Verse");
    expect(purgeNote).not.toHaveBeenCalled();
    await press("Delete for good");
    expect(purgeNote).toHaveBeenCalledWith(1);
  });
});
