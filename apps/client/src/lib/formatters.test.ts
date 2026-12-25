import { beforeEach, describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));

const get = mock<(name: string) => { value: string } | undefined>();
const cookies = mock(async () => ({ get }));
let acceptLanguage: string | null = null;
const headers = async () =>
  new Headers(acceptLanguage ? { "accept-language": acceptLanguage } : {});
mock.module("next/headers", () => ({ cookies, headers }));

const { DEFAULT_EFFECTIVE_SETTINGS, effectiveSettings } =
  await import("@/lib/settings/effective");
let settings = DEFAULT_EFFECTIVE_SETTINGS;
let projectSettings = new Map<number, typeof settings>();
mock.module("@/lib/settings/server", () => ({
  cachedEffectiveSettings: async (projectId?: number) =>
    (projectId === undefined ? undefined : projectSettings.get(projectId)) ??
    settings,
}));

const { cachedFormatters, viewerFormat } = await import("./formatters");
const { DEFAULT_FORMAT_PREFS, runtimeZone } =
  await import("@workspace/ui/lib/formatters");

function request(cookie?: string) {
  settings = DEFAULT_EFFECTIVE_SETTINGS;
  projectSettings = new Map();
  acceptLanguage = null;
  cookies.mockClear();
  get.mockReset();
  get.mockImplementation((name) =>
    name === "viewer_zone" && cookie !== undefined
      ? { value: cookie }
      : undefined
  );
}

beforeEach(() => request());

describe("viewerFormat and cachedFormatters", () => {
  it("resolves auto to the browser's zone cookie and formats in it", async () => {
    request("Asia/Tokyo");

    expect(await viewerFormat()).toEqual({
      prefs: { ...DEFAULT_FORMAT_PREFS, weekStart: 1 },
      browserLocale: "en-GB",
      zone: "Asia/Tokyo",
      renderedAt: expect.any(Number),
    });
    const format = await cachedFormatters();
    expect(format.timeZone).toBe("Asia/Tokyo");
    expect(format.time("2026-08-03T14:05:00Z")).toBe("23:05");
  });

  it("falls back to the runtime zone when the cookie is absent or invalid", async () => {
    expect((await viewerFormat()).zone).toBe(runtimeZone());

    request("Mars/Olympus");
    expect((await viewerFormat()).zone).toBe(runtimeZone());
  });

  it("writes dates the way the browser's region does until a setting says otherwise", async () => {
    request("UTC");
    acceptLanguage = "en-US,en;q=0.9";
    const { prefs } = await viewerFormat();
    expect(prefs).toMatchObject({
      locale: "en-US",
      clock: "12h",
      weekStart: 0,
    });

    request("UTC");
    acceptLanguage = "en-US,en;q=0.9";
    settings = effectiveSettings(
      { "formats.locale": "de-DE", "formats.weekStart": "sunday" },
      "v1"
    );
    expect((await viewerFormat()).prefs).toMatchObject({
      locale: "de-DE",
      clock: "24h",
      weekStart: 0,
    });
  });

  it("applies project format settings and time zone independently of global settings", async () => {
    request("Asia/Tokyo");
    settings = effectiveSettings({ "formats.weekStart": "monday" }, "v1");
    projectSettings.set(
      7,
      effectiveSettings(
        {
          "formats.weekStart": "saturday",
          "formats.clock": "12h",
          "formats.timeZone": "Europe/London",
        },
        "v2"
      )
    );

    expect((await viewerFormat(7)).prefs).toEqual({
      ...DEFAULT_FORMAT_PREFS,
      clock: "12h",
      weekStart: 6,
      timeZone: "Europe/London",
    });
    expect((await viewerFormat()).prefs.weekStart).toBe(1);
    expect((await cachedFormatters(7)).timeZone).toBe("Europe/London");
    expect((await cachedFormatters()).timeZone).toBe("Asia/Tokyo");
  });
});
