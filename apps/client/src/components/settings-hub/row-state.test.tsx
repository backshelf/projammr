import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ReactNode } from "react";
import type { RegisteredSetting } from "@workspace/settings";
import { z } from "zod";
import { effectiveSettings } from "@/lib/settings/effective";
import { SettingsProvider } from "@/lib/settings/provider";
import { HubRowsProvider } from "./hub-rows";
import { useSettingRow } from "./row-state";

mock.module("./api", () => ({
  lockSettings: mock(async () => ({})),
}));

afterEach(cleanup);

describe("useSettingRow", () => {
  it("clears both the invalid draft and its validation error on leave()", () => {
    const definition = {
      key: "fixture.count",
      group: "fixture",
      label: "Count",
      description: "Test numeric setting",
      keywords: [],
      audience: "all",
      scopes: ["user"],
      control: { kind: "number" },
      schema: z.number().min(1).max(100),
      default: 25,
    } as unknown as RegisteredSetting;
    const row = {
      effective: 25,
      source: "default" as const,
      values: {},
      writable: { user: true },
      lockable: {},
      lockedBy: null,
    };

    const wrapper = ({ children }: { children: ReactNode }) => (
      <SettingsProvider initial={effectiveSettings({}, "v1")}>
        <HubRowsProvider
          initial={{ [definition.key]: row } as never}
          projectId={1}
          userId="u1"
        >
          {children}
        </HubRowsProvider>
      </SettingsProvider>
    );

    const { result } = renderHook(() => useSettingRow(definition, "user"), {
      wrapper,
    });

    expect(result.current?.error).toBeNull();

    // Enter an out-of-range value that fails schema validation.
    act(() => {
      result.current?.change(-999);
    });
    expect(result.current?.error).not.toBeNull();
    expect(result.current?.value).toBe(-999);

    // Blurring the row reverts the draft and clears the stale error.
    act(() => {
      result.current?.leave();
    });
    expect(result.current?.value).toBe(25);
    expect(result.current?.error).toBeNull();
  });
});
