import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { AppThemeProvider } from "@/components/theme/AppThemeProvider";
import { DEFAULT_EFFECTIVE_SETTINGS } from "@/lib/settings/effective";
import { SettingsProvider } from "@/lib/settings/provider";
import type { BlockEditorProps } from "@workspace/ui/components/block-editor";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ReactNode } from "react";

let saveResult: unknown = { id: 1 };
let saveHandler: (
  entityType: string,
  entityId: number,
  fieldName: string,
  payload: string
) => Promise<unknown> = async () => saveResult;
const saveRichText = mock(
  (entityType: string, entityId: number, fieldName: string, payload: string) =>
    saveHandler(entityType, entityId, fieldName, payload)
);
mock.module("@/actions/save-description", () => ({ saveRichText }));

const toastError = mock();
mock.module("sonner", () => ({ toast: { error: toastError } }));

let mayEdit = true;
mock.module("@/hooks/use-project-role", () => ({
  useProjectRole: () => ({
    role: mayEdit ? "editor" : "viewer",
    can: () => mayEdit,
  }),
}));

let mountedEditorCount = 0;
mock.module("next/dynamic", () => ({
  __esModule: true,
  default: () =>
    function StubDynamicEditor(props: BlockEditorProps) {
      mountedEditorCount++;
      return (
        <div data-testid="stub-block-editor" data-aria-label={props.ariaLabel}>
          <textarea
            aria-label="Rich editor"
            defaultValue={props.value}
            onChange={(e) => props.onChange?.(e.target.value)}
          />
        </div>
      );
    },
}));

const { default: Description } = await import("./Description");

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <SettingsProvider initial={DEFAULT_EFFECTIVE_SETTINGS} userId={null}>
      <AppThemeProvider bindThemeHotkey={false}>{children}</AppThemeProvider>
    </SettingsProvider>
  );
}

const SAMPLE_DOC = JSON.stringify([
  {
    type: "paragraph",
    content: [
      { type: "text", text: "Chorus " },
      { type: "text", text: "lift", styles: { bold: true } },
    ],
  },
]);

afterEach(() => {
  cleanup();
  saveRichText.mockClear();
  toastError.mockClear();
  saveResult = { id: 1 };
  saveHandler = async () => saveResult;
  mayEdit = true;
  mountedEditorCount = 0;
});

describe("Description", () => {
  it("renders lightweight read-only prose at rest without mounting BlockNoteEditor", () => {
    render(
      <Description
        entityType="collection"
        entityId={1}
        text={SAMPLE_DOC}
        label="NOTES"
      />,
      { wrapper: Wrapper }
    );

    expect(screen.queryByTestId("stub-block-editor")).toBeNull();
    expect(mountedEditorCount).toBe(0);
    expect(screen.getByText("lift").tagName).toBe("STRONG");
  });

  it("never mounts BlockNoteEditor for viewers", () => {
    mayEdit = false;
    render(
      <Description
        entityType="collection"
        entityId={1}
        text={SAMPLE_DOC}
        label="NOTES"
      />,
      { wrapper: Wrapper }
    );

    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    fireEvent.click(screen.getByText("lift"));
    expect(screen.queryByTestId("stub-block-editor")).toBeNull();
    expect(mountedEditorCount).toBe(0);
  });

  it("gives Edit a touch-sized hit area on a touchscreen", () => {
    render(
      <Description
        entityType="collection"
        entityId={1}
        text={SAMPLE_DOC}
        label="NOTES"
      />,
      { wrapper: Wrapper }
    );
    expect(screen.getByRole("button", { name: "Edit" }).className).toContain(
      "coarse:after:-inset-3.5"
    );
  });

  it("lazy-mounts BlockNoteEditor on edit intent and tracks save state, retry, and beforeunload", async () => {
    render(
      <Description
        entityType="collection"
        entityId={1}
        text={SAMPLE_DOC}
        label="NOTES"
      />,
      { wrapper: Wrapper }
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const editor = await screen.findByLabelText("Rich editor");
    expect(mountedEditorCount).toBe(1);

    saveResult = { error: "Network down", status: 500 };
    fireEvent.change(editor, {
      target: { value: JSON.stringify([{ type: "paragraph", content: [] }]) },
    });

    const dirtyEvent = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirtyEvent);
    expect(dirtyEvent.defaultPrevented).toBe(true);

    await waitFor(
      () => {
        expect(saveRichText).toHaveBeenCalledTimes(1);
      },
      { timeout: 3000 }
    );

    expect(toastError).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Error")).toBeTruthy();

    // Retry succeeds and clears dirty state
    saveResult = { id: 1 };
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    });

    expect(saveRichText).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Saved")).toBeTruthy();

    const cleanEvent = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(cleanEvent);
    expect(cleanEvent.defaultPrevented).toBe(false);
  });

  it("retries saving when clicking the error toast Retry action after error re-render", async () => {
    render(
      <Description
        entityType="collection"
        entityId={1}
        text={SAMPLE_DOC}
        label="NOTES"
      />,
      { wrapper: Wrapper }
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const editor = await screen.findByLabelText("Rich editor");

    saveResult = { error: "Socket hangup", status: 500 };
    fireEvent.change(editor, {
      target: { value: JSON.stringify([{ type: "paragraph", content: [] }]) },
    });

    await waitFor(
      () => {
        expect(saveRichText).toHaveBeenCalledTimes(1);
      },
      { timeout: 3000 }
    );

    // Wait for setSaveStatus("error") re-render and its effects to flush.
    await screen.findByText("Error");
    expect(toastError).toHaveBeenCalledTimes(1);

    const toastOptions = toastError.mock.calls[0]?.[1] as
      { action?: { label: string; onClick: () => void } } | undefined;
    expect(toastOptions?.action?.label).toBe("Retry");

    saveResult = { id: 1 };
    await act(async () => {
      toastOptions?.action?.onClick();
    });

    expect(saveRichText).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Saved")).toBeTruthy();
  });

  it("serializes overlapping saves and coalesces edits made while a save is in flight", async () => {
    const deferreds: Array<{
      payload: string;
      resolve: (value: unknown) => void;
    }> = [];
    let inFlight = 0;
    let maxConcurrent = 0;
    const savedOrder: string[] = [];

    saveHandler = (_type, _id, _field, payload) => {
      inFlight++;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      return new Promise((resolve) => {
        deferreds.push({
          payload,
          resolve: (value) => {
            inFlight--;
            savedOrder.push(payload);
            resolve(value);
          },
        });
      });
    };

    const { unmount } = render(
      <Description
        entityType="collection"
        entityId={1}
        text={SAMPLE_DOC}
        label="NOTES"
      />,
      { wrapper: Wrapper }
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const editor = await screen.findByLabelText("Rich editor");

    const v1 = JSON.stringify([{ type: "paragraph", content: "v1" }]);
    const v2 = JSON.stringify([{ type: "paragraph", content: "v2" }]);
    const v3 = JSON.stringify([{ type: "paragraph", content: "v3" }]);

    fireEvent.change(editor, { target: { value: v1 } });

    await waitFor(
      () => {
        expect(deferreds).toHaveLength(1);
      },
      { timeout: 3000 }
    );
    expect(deferreds[0]!.payload).toBe(v1);

    // Edit twice while the first save is still in flight, then unmount.
    // Neither the edits nor the unmount may start a concurrent save.
    fireEvent.change(editor, { target: { value: v2 } });
    fireEvent.change(editor, { target: { value: v3 } });
    unmount();

    expect(saveRichText).toHaveBeenCalledTimes(1);
    expect(maxConcurrent).toBe(1);

    // Resolving the first save should trigger one trailing save with the latest coalesced payload (v3).
    await act(async () => {
      deferreds[0]!.resolve({ id: 1 });
    });

    await waitFor(() => {
      expect(deferreds).toHaveLength(2);
    });
    expect(deferreds[1]!.payload).toBe(v3);
    expect(maxConcurrent).toBe(1);

    await act(async () => {
      deferreds[1]!.resolve({ id: 1 });
    });

    expect(savedOrder).toEqual([v1, v3]);
    expect(saveRichText).toHaveBeenCalledTimes(2);
  });

  it("deduplicates unmount flushes against an identical in-flight save", async () => {
    let resolveSave!: (value: unknown) => void;
    saveHandler = () =>
      new Promise((resolve) => {
        resolveSave = resolve;
      });

    const { unmount } = render(
      <Description
        entityType="collection"
        entityId={1}
        text={SAMPLE_DOC}
        label="NOTES"
      />,
      { wrapper: Wrapper }
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const editor = await screen.findByLabelText("Rich editor");

    const v1 = JSON.stringify([{ type: "paragraph", content: "v1" }]);
    fireEvent.change(editor, { target: { value: v1 } });

    await waitFor(
      () => {
        expect(saveRichText).toHaveBeenCalledTimes(1);
      },
      { timeout: 3000 }
    );

    // Unmounting while v1 is already in flight must not dispatch a duplicate PATCH.
    unmount();
    expect(saveRichText).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSave({ id: 1 });
    });
    expect(saveRichText).toHaveBeenCalledTimes(1);
  });

  it("keeps the save status live region mounted while idle and updates it in place", async () => {
    let resolveSave!: (value: unknown) => void;
    saveHandler = () =>
      new Promise((resolve) => {
        resolveSave = resolve;
      });

    render(
      <Description
        entityType="collection"
        entityId={1}
        text={SAMPLE_DOC}
        label="NOTES"
      />,
      { wrapper: Wrapper }
    );

    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toBe("");
    expect(status.classList.contains("sr-only")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const editor = await screen.findByLabelText("Rich editor");
    fireEvent.change(editor, {
      target: { value: JSON.stringify([{ type: "paragraph", content: "v1" }]) },
    });

    await waitFor(
      () => {
        expect(status.textContent).toContain("Saving…");
      },
      { timeout: 3000 }
    );
    expect(screen.getByRole("status")).toBe(status);
    expect(status.classList.contains("sr-only")).toBe(false);

    await act(async () => {
      resolveSave({ id: 1 });
    });
    expect(screen.getByRole("status")).toBe(status);
    expect(status.textContent).toContain("Saved");
  });

  it("exposes programmatic completion state for read-only checklist items", () => {
    const checklistDoc = JSON.stringify([
      {
        type: "checkListItem",
        props: { checked: true },
        content: [{ type: "text", text: "Bounce stems" }],
      },
      {
        type: "checkListItem",
        props: { checked: false },
        content: [{ type: "text", text: "Print master" }],
      },
    ]);

    render(
      <Description
        entityType="track"
        entityId={2}
        text={checklistDoc}
        label="NOTES"
      />,
      { wrapper: Wrapper }
    );

    const completed = screen.getByText("Completed");
    const notCompleted = screen.getByText("Not completed");
    expect(completed.classList.contains("sr-only")).toBe(true);
    expect(notCompleted.classList.contains("sr-only")).toBe(true);
    expect(completed.parentElement?.textContent).toContain("Bounce stems");
    expect(notCompleted.parentElement?.textContent).toContain("Print master");
  });
});
