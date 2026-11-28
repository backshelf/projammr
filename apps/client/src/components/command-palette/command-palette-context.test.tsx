import {
  CommandPaletteProvider,
  useCommandPalette,
} from "@/components/command-palette/command-palette-context";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "bun:test";
import type { ReactNode } from "react";

const wrapper = ({ children }: { children: ReactNode }) => (
  <CommandPaletteProvider>{children}</CommandPaletteProvider>
);

describe("command palette context", () => {
  it("seeds initialQuery on openWith and clears stale seeds on a plain open", () => {
    const { result } = renderHook(() => useCommandPalette(), { wrapper });

    act(() => result.current.setOpen(true));
    expect(result.current.open).toBe(true);
    expect(result.current.initialQuery).toBe("");

    act(() => result.current.openWith("status "));
    expect(result.current.open).toBe(true);
    expect(result.current.initialQuery).toBe("status ");

    act(() => result.current.setOpen(false));
    act(() => result.current.setOpen(true));
    expect(result.current.initialQuery).toBe("");
  });
});
