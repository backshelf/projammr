import { describe, expect, it, mock } from "bun:test";
import { act, renderHook } from "@testing-library/react";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import type { ReactNode } from "react";
import { useDeleteGate } from "./use-delete-gate";

const withStatusConfirm =
  (confirm: boolean) =>
  ({ children }: { children: ReactNode }) => (
    <PoliciesProvider
      policies={{
        ...DEFAULT_POLICIES,
        feedback: {
          ...DEFAULT_POLICIES.feedback,
          confirmDeletes: {
            ...DEFAULT_POLICIES.feedback.confirmDeletes,
            status: confirm,
          },
        },
      }}
    >
      {children}
    </PoliciesProvider>
  );

describe("useDeleteGate", () => {
  it("holds deletion behind confirmation and runs with the pending target only when confirmed", async () => {
    const remove = mock();
    const { result } = renderHook(() =>
      useDeleteGate<number>("status", remove)
    );

    act(() => result.current.request(7));
    expect(result.current.dialog.open).toBe(true);
    expect(result.current.pending).toBe(7);
    expect(remove).not.toHaveBeenCalled();

    await act(() => result.current.dialog.onConfirm());
    expect(remove).toHaveBeenCalledWith(7);
  });

  it("never deletes after dismissal even if onConfirm fires late, and tracks subsequent requests", async () => {
    const remove = mock();
    const { result } = renderHook(() =>
      useDeleteGate<number>("status", remove)
    );

    act(() => result.current.request(7));
    act(() => result.current.dialog.onOpenChange(false));
    await act(() => result.current.dialog.onConfirm());
    expect(remove).not.toHaveBeenCalled();

    act(() => result.current.request(8));
    await act(() => result.current.dialog.onConfirm());
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith(8);
  });

  it("deletes immediately without dialog only when that kind's confirmation setting is off", () => {
    const removeStatus = mock();
    const statusHook = renderHook(
      () => useDeleteGate<number>("status", removeStatus),
      { wrapper: withStatusConfirm(false) }
    );
    act(() => statusHook.result.current.request(7));
    expect(removeStatus).toHaveBeenCalledWith(7);
    expect(statusHook.result.current.dialog.open).toBe(false);

    const removeLabel = mock();
    const labelHook = renderHook(
      () => useDeleteGate<void>("label", removeLabel),
      {
        wrapper: withStatusConfirm(false),
      }
    );
    act(() => labelHook.result.current.request());
    expect(labelHook.result.current.dialog.open).toBe(true);
    expect(removeLabel).not.toHaveBeenCalled();
  });
});
