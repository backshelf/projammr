import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { DEFAULT_FORMAT_PREFS } from "@workspace/ui/lib/formatters";
import { useFormat } from "@workspace/ui/components/format-provider";

mock.module("@/lib/browser-api", () => ({ browserApi: {} }));

const { SettingsFormatProvider } = await import("./SettingsFormatProvider");
const { SettingsProvider } = await import("@/lib/settings/provider");
const { DEFAULT_EFFECTIVE_SETTINGS, effectiveSettings } =
  await import("@/lib/settings/effective");

afterEach(cleanup);

const Probe = ({ id }: { id: string }) => (
  <output data-testid={id}>{useFormat().weekStart}</output>
);

describe("SettingsFormatProvider", () => {
  it("scopes formatting to the nested project store and reacts to live updates without affecting outer providers", () => {
    const page = (settings: typeof DEFAULT_EFFECTIVE_SETTINGS) => (
      <SettingsProvider initial={DEFAULT_EFFECTIVE_SETTINGS} userId="u1">
        <SettingsFormatProvider
          prefs={DEFAULT_FORMAT_PREFS}
          zone={"UTC"}
          browserLocale={"en-GB"}
          renderedAt={0}
        >
          <Probe id="outside" />
          <SettingsProvider initial={settings} projectId={7}>
            <SettingsFormatProvider
              prefs={DEFAULT_FORMAT_PREFS}
              zone={"UTC"}
              browserLocale={"en-GB"}
              renderedAt={0}
            >
              <Probe id="inside" />
            </SettingsFormatProvider>
          </SettingsProvider>
        </SettingsFormatProvider>
      </SettingsProvider>
    );

    const { rerender } = render(
      page(effectiveSettings({ "formats.weekStart": "sunday" }, "v2"))
    );
    expect(screen.getByTestId("outside").textContent).toBe("0");
    expect(screen.getByTestId("inside").textContent).toBe("0");

    rerender(page(effectiveSettings({ "formats.weekStart": "monday" }, "v3")));
    expect(screen.getByTestId("inside").textContent).toBe("1");
    expect(screen.getByTestId("outside").textContent).toBe("0");
  });
});
