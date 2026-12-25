import { act, renderHook } from "@testing-library/react";
import { expect, it, mock } from "bun:test";

const write = mock();
mock.module("@/hooks/use-param-writer", () => ({
  useParamWriter: () => ({ write, pending: false }),
}));

const { useCloseStudio } = await import("./use-close-studio");

it("clears every param the drawer reads and leaves the track where it is", () => {
  const { result } = renderHook(() => useCloseStudio());
  act(() => result.current());
  expect(write).toHaveBeenCalledWith({
    studio: null,
    session: null,
    branch: null,
    from: null,
    to: null,
    checkpoints: null,
    setComment: null,
  });
});
