import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { useState } from "react";

mock.module("next/navigation", () => ({
  useRouter: () => ({ back: mock(), push: mock() }),
}));

// Like the real editor, this reads its value once, when it mounts.
function OnceEditor({
  value,
  onChange,
}: {
  value?: string;
  onChange?: (json: string) => void;
}) {
  const [text, setText] = useState(value ?? "");
  return (
    <textarea
      aria-label="Notes"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange?.(e.target.value);
      }}
    />
  );
}
mock.module("next/dynamic", () => ({ default: () => OnceEditor }));

const { EntityForm, useEntityForm } = await import("./EntityForm");
const { dropFormDraft, formDraft, keepFormDraft } =
  await import("./form-drafts");

afterEach(() => {
  cleanup();
  dropFormDraft("test");
});

type Draft = { notes: string };
const fields = [
  { name: "notes" as const, label: "Notes", type: "blocknote" as const },
];

function Harness() {
  const { form, onSubmit, discardDraft, restored } = useEntityForm<
    Draft,
    Draft,
    object
  >({
    fields,
    defaultValues: { notes: "" },
    draftKey: "test",
    submit: async () => ({}),
    created: () => "Created",
    createdHref: () => "/created",
  });
  return (
    <EntityForm
      id="test"
      form={form}
      onSubmit={onSubmit}
      fields={fields}
      submitLabel="Create"
      busyLabel="Creating…"
      discardDraft={discardDraft}
      restored={restored}
    />
  );
}

const notes = () => screen.getByLabelText("Notes") as HTMLTextAreaElement;

describe("a kept draft", () => {
  it("reaches the block editor when it is put back and when it is emptied", async () => {
    await act(async () => void render(<Harness />));
    await act(async () => {
      fireEvent.change(notes(), { target: { value: "bridge needs work" } });
    });
    cleanup();

    await act(async () => void render(<Harness />));
    expect(notes().value).toBe("bridge needs work");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Start again" }));
    });
    expect(notes().value).toBe("");
  });

  it("does not remount the editor as it is typed in", async () => {
    await act(async () => void render(<Harness />));
    const before = notes();
    await act(async () => {
      fireEvent.change(notes(), { target: { value: "b" } });
    });
    expect(notes() === before).toBe(true);
  });

  it("is not kept while the form holds what it started with", () => {
    const start = { title: "", artists: "Night Bus", notes: "" };
    keepFormDraft("test", { ...start, title: "Song" }, start);
    expect(formDraft("test")).toEqual({ ...start, title: "Song" });

    // The block editor hands back an empty document for a blank note.
    keepFormDraft(
      "test",
      { ...start, notes: '[{"type":"paragraph","content":[]}]' },
      start
    );
    expect(formDraft("test")).toBeUndefined();
  });
});
