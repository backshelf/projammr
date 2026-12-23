import { afterEach, describe, expect, it, mock } from "bun:test";
import { act, renderHook } from "@testing-library/react";
import type { CLEAR as ClearMarker } from "./use-inline-edit";

const patchField = mock(
  async (): Promise<{ id: number } | { error: string }> => ({ id: 1 })
);
mock.module("@/actions/patch-field", () => ({ patchField }));

const { CLEAR, useInlineEdit } = await import("./use-inline-edit");

afterEach(() => {
  patchField.mockClear();
});

describe("useInlineEdit", () => {
  it("saves null when prepare returns CLEAR", async () => {
    const { result } = renderHook(() =>
      useInlineEdit({
        entityType: "collection",
        entityId: 1,
        fieldName: "releaseDate",
        value: "2026-01-01",
        prepare: (draft): string | typeof ClearMarker =>
          draft ? draft : (CLEAR as typeof ClearMarker),
      })
    );

    act(() => result.current.setDraft(""));
    await act(async () => {
      await result.current.submit();
    });

    expect(patchField).toHaveBeenCalledWith(
      "collection",
      1,
      "releaseDate",
      null
    );
  });

  it("still refuses a blank draft when prepare returns null", async () => {
    const { result } = renderHook(() =>
      useInlineEdit({
        entityType: "collection",
        entityId: 1,
        fieldName: "title",
        value: "Old title",
      })
    );

    act(() => result.current.begin());
    act(() => result.current.setDraft(""));
    await act(async () => {
      await result.current.submit();
    });

    expect(patchField).not.toHaveBeenCalled();
    expect(result.current.isEditing).toBe(true);
  });

  it("closes without calling patchField when trimmed draft equals current value", async () => {
    const { result } = renderHook(() =>
      useInlineEdit({
        entityType: "track",
        entityId: 7,
        fieldName: "title",
        value: "Nightfall",
      })
    );

    act(() => result.current.begin());
    act(() => result.current.setDraft("  Nightfall  "));
    await act(async () => {
      await result.current.submit();
    });

    expect(patchField).not.toHaveBeenCalled();
    expect(result.current.isEditing).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("calls event.stopPropagation() and cancels on Escape", () => {
    const { result } = renderHook(() =>
      useInlineEdit({
        entityType: "track",
        entityId: 7,
        fieldName: "title",
        value: "Nightfall",
      })
    );

    act(() => result.current.begin());
    act(() => result.current.setDraft("Changed"));

    const stopPropagation = mock();
    act(() => {
      result.current.onKeyDown({
        key: "Escape",
        stopPropagation,
        preventDefault: mock(),
      } as unknown as React.KeyboardEvent<HTMLElement>);
    });

    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(result.current.isEditing).toBe(false);
    expect(result.current.draft).toBe("Nightfall");
  });

  it("shows optimisticValue while patchField is in flight and reverts with error on failure", async () => {
    let resolvePatch!: (value: { id: number } | { error: string }) => void;
    patchField.mockImplementationOnce(
      () =>
        new Promise<{ id: number } | { error: string }>((resolve) => {
          resolvePatch = resolve;
        })
    );

    const { result } = renderHook(() =>
      useInlineEdit({
        entityType: "track",
        entityId: 7,
        fieldName: "title",
        value: "Nightfall",
      })
    );

    act(() => result.current.begin());
    act(() => result.current.setDraft("Daybreak"));

    let submitPromise!: Promise<void>;
    act(() => {
      submitPromise = result.current.submit();
    });

    expect(result.current.isEditing).toBe(false);
    expect(result.current.isSaving).toBe(true);
    expect(result.current.optimisticValue).toBe("Daybreak");

    await act(async () => {
      resolvePatch({ error: "Title already exists" });
      await submitPromise;
    });

    expect(result.current.isSaving).toBe(false);
    expect(result.current.optimisticValue).toBe("Nightfall");
    expect(result.current.isEditing).toBe(true);
    expect(result.current.error).toBe("Title already exists");
  });
});
