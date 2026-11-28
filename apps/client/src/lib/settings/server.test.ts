import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  spyOn,
} from "bun:test";
import { isSignedOut, type SessionState } from "@/lib/session-state";

mock.module("server-only", () => ({}));

type Result = { data?: unknown; error?: unknown; response: Response };
const GET = mock<(path: string, init: unknown) => Promise<Result>>();
mock.module("@/lib/server-api", () => ({ serverApi: { GET } }));

const cachedInstance = mock<() => Promise<unknown>>();
mock.module("@/lib/server-data", () => ({ cachedInstance }));

const getCachedSession = mock<() => Promise<SessionState>>();
mock.module("@/lib/session", () => ({ getCachedSession, isSignedOut }));

const { cachedEffectiveSettings, cachedSettingsHub } = await import("./server");
const { DEFAULT_SETTINGS } = await import("./effective");

const member = {
  kind: "member",
  user: { id: "u1" },
  session: { id: "s1" },
} as unknown as SessionState;

const ok = (data: unknown): Result => ({
  data,
  response: new Response(null, { status: 200 }),
});

let warn: ReturnType<typeof spyOn<Console, "warn">>;

beforeEach(() => {
  GET.mockReset();
  cachedInstance.mockReset();
  getCachedSession.mockReset();
  getCachedSession.mockResolvedValue(member);
  warn = spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  warn.mockRestore();
});

describe("cachedEffectiveSettings", () => {
  it("layers server values over registry defaults and forwards the project id", async () => {
    GET.mockResolvedValue(
      ok({ values: { "editor.rhymePrefix": "!" }, version: "v" })
    );

    const { values } = await cachedEffectiveSettings(5);

    expect(GET).toHaveBeenCalledWith("/api/settings/effective", {
      params: { query: { project: "5" } },
    });
    expect(values["editor.rhymePrefix"]).toBe("!");
    expect(values["instance-access.registration"]).toBe("open");
  });

  it("falls back to registry defaults when the API fails or is unreachable", async () => {
    GET.mockResolvedValue({
      error: { error: "Internal" },
      response: new Response(null, { status: 500 }),
    });
    expect((await cachedEffectiveSettings()).values).toEqual(DEFAULT_SETTINGS);

    GET.mockRejectedValue(new TypeError("fetch failed"));
    expect((await cachedEffectiveSettings()).values).toEqual(DEFAULT_SETTINGS);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("uses public instance settings without calling the authenticated endpoint when signed out or guest", async () => {
    getCachedSession.mockResolvedValue({ kind: "signed-out" });
    cachedInstance.mockResolvedValue({
      registration: "closed",
      hasUsers: true,
      emailEnabled: false,
      version: "1.0.0",
      updateCheck: false,
      settings: { "instance-access.registration": "closed" },
    });

    const read = await cachedEffectiveSettings();

    expect(GET).not.toHaveBeenCalled();
    expect(read).toEqual({
      values: {
        ...DEFAULT_SETTINGS,
        "instance-access.registration": "closed",
      },
      version: 'public:{"instance-access.registration":"closed"}',
    });

    getCachedSession.mockResolvedValue({
      ...member,
      kind: "guest",
    } as SessionState);
    cachedInstance.mockRejectedValue(new TypeError("fetch failed"));
    expect((await cachedEffectiveSettings()).values).toEqual(DEFAULT_SETTINGS);
    expect(GET).not.toHaveBeenCalled();
  });
});

describe("cachedSettingsHub", () => {
  it("propagates API refusals and network errors rather than falling back", async () => {
    GET.mockResolvedValue({
      error: { error: "Not found" },
      response: new Response(null, { status: 404 }),
    });
    expect(await cachedSettingsHub(7)).toMatchObject({ status: 404 });

    GET.mockRejectedValue(new TypeError("fetch failed"));
    expect(await cachedSettingsHub()).toEqual({ error: "fetch failed" });
  });
});
