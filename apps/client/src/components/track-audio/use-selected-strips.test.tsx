import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, jest, mock } from "bun:test";
import { advanceTimersByTimeAsync } from "@workspace/test/timers";
import type { ReactNode } from "react";

const PATCH = mock(async () => ({
  data: {},
  response: new Response(null, { status: 200 }),
}));
mock.module("@/lib/browser-api", () => ({ browserApi: { PATCH } }));

const { useSelectedStrips } = await import("./use-selected-strips");
const { policiesFrom } = await import("@/lib/policies/from-settings");
const { PoliciesProvider } = await import("@/lib/policies/provider");
const { SettingsProvider } = await import("@/lib/settings/provider");
const { effectiveSettings } = await import("@/lib/settings/effective");

afterEach(() => jest.useRealTimers());

function withStrips(strips: string[]) {
  const initial = effectiveSettings({ "visuals.strips": strips }, "v1");
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <SettingsProvider initial={initial} userId="u1">
        <PoliciesProvider policies={policiesFrom(initial.values)}>
          {children}
        </PoliciesProvider>
      </SettingsProvider>
    );
  };
}

describe("useSelectedStrips", () => {
  it("draws loudness when Analysis opens on nothing, and keeps only what is then chosen", async () => {
    jest.useFakeTimers();
    PATCH.mockClear();
    const { result } = renderHook(useSelectedStrips, {
      wrapper: withStrips([]),
    });
    expect(result.current.strips).toEqual([]);

    act(() => result.current.look());
    expect(result.current.strips).toEqual(["loudness"]);
    await act(async () => {
      await advanceTimersByTimeAsync(300);
    });
    expect(PATCH).not.toHaveBeenCalled();

    act(() => result.current.toggle("spectrogram"));
    expect(result.current.strips).toEqual(["loudness", "spectrogram"]);
    act(() => result.current.toggle("loudness"));
    act(() => result.current.toggle("spectrogram"));
    expect(result.current.strips).toEqual([]);
  });

  it("shows the setting's known strips and saves a toggle to it", async () => {
    jest.useFakeTimers();
    PATCH.mockClear();
    const { result } = renderHook(useSelectedStrips, {
      wrapper: withStrips(["loudness", "pitch", "change"]),
    });

    act(() => result.current.toggle("spectrogram"));
    act(() => result.current.toggle("loudness"));

    expect(result.current.strips).toEqual(["change", "spectrogram"]);
    await act(async () => {
      await advanceTimersByTimeAsync(300);
    });
    expect(PATCH).toHaveBeenCalledTimes(1);
    expect(PATCH.mock.calls[0]).toMatchObject([
      "/api/settings/{scope}/{id}",
      {
        params: { path: { scope: "user", id: "u1" } },
        body: { "visuals.strips": ["change", "spectrogram"] },
      },
    ]);
  });
});
