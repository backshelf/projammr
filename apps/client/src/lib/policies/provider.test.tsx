import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
  mock,
} from "bun:test";
import { act, render, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";

const PATCH = mock(async () => ({
  data: {},
  response: new Response(null, { status: 200 }),
}));
mock.module("@/lib/browser-api", () => ({ browserApi: { PATCH } }));

const { DEFAULT_POLICIES } = await import("./policies");
const { PoliciesProvider, useFeedbackPolicy, useLabPolicy, usePlaybackPolicy } =
  await import("./provider");
const { SettingsProvider, useUserSettingsWrite } =
  await import("@/lib/settings/provider");
const { DEFAULT_EFFECTIVE_SETTINGS, effectiveSettings } =
  await import("@/lib/settings/effective");
const { policiesFrom } = await import("./from-settings");

describe("PoliciesProvider", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("follows a setting written after the first render without waiting on the server", () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <SettingsProvider initial={DEFAULT_EFFECTIVE_SETTINGS} userId="u1">
        <PoliciesProvider policies={DEFAULT_POLICIES}>
          {children}
        </PoliciesProvider>
      </SettingsProvider>
    );
    const { result } = renderHook(
      () => ({
        feedback: useFeedbackPolicy(),
        playback: usePlaybackPolicy(),
        write: useUserSettingsWrite(),
      }),
      { wrapper }
    );

    act(() => {
      void result.current.write({
        "feedback.undoWindow": 9,
        "playback.crossfade": 2,
      });
    });

    expect(result.current.feedback.undoWindowMs).toBe(9000);
    expect(result.current.playback.crossfadeSeconds).toBe(2);
    expect(PATCH).not.toHaveBeenCalled();
  });

  it("follows a project's settings inside the project's provider and not outside it", () => {
    const projectSettings = effectiveSettings(
      { "lab.normaliseTarget": -9 },
      "v2"
    );
    const projectPolicies = policiesFrom(projectSettings.values);
    const Probe = ({ id }: { id: string }) => (
      <output data-testid={id}>{useLabPolicy().normaliseTargetLufs}</output>
    );

    render(
      <SettingsProvider initial={DEFAULT_EFFECTIVE_SETTINGS} userId="u1">
        <PoliciesProvider policies={DEFAULT_POLICIES}>
          <Probe id="outside" />
          <SettingsProvider initial={projectSettings} projectId={7}>
            <PoliciesProvider policies={projectPolicies}>
              <Probe id="inside" />
            </PoliciesProvider>
          </SettingsProvider>
        </PoliciesProvider>
      </SettingsProvider>
    );

    expect(screen.getByTestId("outside").textContent).toBe("-14");
    expect(screen.getByTestId("inside").textContent).toBe("-9");
  });
});
