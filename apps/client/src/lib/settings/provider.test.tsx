import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
  mock,
} from "bun:test";
import { advanceTimersByTimeAsync } from "@workspace/test/timers";
import { z } from "zod";

const registry = await import("@workspace/settings");
const FIXTURE = {
  group: "fixture",
  label: "Fixture",
  description: "A setting declared by a test.",
  keywords: [],
  control: { kind: "text" },
  audience: "all",
} as const;
const density = registry.defineSetting({
  ...FIXTURE,
  key: "fixture.density",
  scopes: ["user", "instance"],
  schema: z.enum(["comfortable", "compact"]),
  default: "comfortable",
  document: { attribute: "data-density", value: (v) => v },
});
const layout = registry.defineSetting({
  ...FIXTURE,
  key: "fixture.layout",
  scopes: ["project", "instance"],
  schema: z.string(),
  default: "grid",
});
const SETTINGS = {
  ...registry.SETTINGS,
  [density.key]: density,
  [layout.key]: layout,
};
mock.module("@workspace/settings", () => ({
  ...registry,
  SETTINGS,
  isSettingKey: (key: string) => Object.hasOwn(SETTINGS, key),
}));

type Result = { data?: unknown; error?: unknown; response: Response };
const PATCH = mock<(path: string, init: unknown) => Promise<Result>>();
const GET = mock<(path: string, init: unknown) => Promise<Result>>();
mock.module("@/lib/browser-api", () => ({ browserApi: { PATCH, GET } }));

const routerRefresh = mock();
const cacheRefresh = mock();
mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: routerRefresh }),
}));
mock.module("next/cache", () => ({ refresh: cacheRefresh }));

const {
  SettingsProvider,
  useSetting,
  useSettingsRefresh,
  useSettingsWrite,
  useUserSettingsWrite,
} = await import("./provider");
type UserSettingsWriteFn = import("./provider").UserSettingsWriteFn;
const { effectiveSettings } = await import("./effective");
const { SettingsWriteError } = await import("./write-queue");
type SettingsWrite = ReturnType<typeof useSettingsWrite>;
type SettingKey = import("@workspace/settings").SettingKey;

const DENSITY = density.key as SettingKey;
const LAYOUT = layout.key as SettingKey;
const RHYME = "editor.rhymePrefix";
const SYNONYM = "editor.synonymPrefix";

const read = (values: Record<string, unknown> = {}, version = "v1") =>
  effectiveSettings(values, version);

const ok = (data: unknown): Result => ({
  data,
  response: new Response(null, { status: 200 }),
});

const row = (effective: unknown) => ({
  effective,
  source: "user",
  writable: {},
  values: {},
});

const refused = (status: number, code: string): Result => ({
  error: { error: "Refused", code, details: { scope: "user", by: "instance" } },
  response: new Response(null, { status }),
});

const sent = (index = 0) =>
  PATCH.mock.calls[index]?.[1] as {
    params: { path: { scope: string; id: string } };
    body: Record<string, unknown>;
  };

const captured: SettingsWrite[] = [];
function CaptureWrite() {
  captured.push(useSettingsWrite());
  return null;
}
const writer = {
  get write() {
    return captured.at(-1)!.write;
  },
  get pending() {
    return captured.at(-1)!.pending;
  },
};

function Probe({ id, setting }: { id: string; setting: SettingKey }) {
  return <span data-testid={id}>{String(useSetting(setting))}</span>;
}

const shown = (id: string) => screen.getByTestId(id).textContent;
const html = () => document.documentElement;

function start(write: () => Promise<unknown>) {
  let outcome!: Promise<unknown>;
  act(() => {
    outcome = write().then(
      () => "saved",
      (error: unknown) => error
    );
  });
  return outcome;
}

const settle = (ms = 300) =>
  act(async () => {
    await advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  jest.useFakeTimers();
  captured.length = 0;
  PATCH.mockReset();
  GET.mockReset();
  routerRefresh.mockReset();
  cacheRefresh.mockReset();
});

afterEach(() => {
  cleanup();
  jest.useRealTimers();
  html().removeAttribute("data-density");
});

describe("SettingsProvider writes", () => {
  const mount = (initial = read()) =>
    render(
      <SettingsProvider initial={initial}>
        <Probe id="rhyme" setting={RHYME} />
        <Probe id="synonym" setting={SYNONYM} />
        <Probe id="density" setting={DENSITY} />
        <CaptureWrite />
      </SettingsProvider>
    );

  it("applies optimistically, batches per scope over 300ms, takes server values, and never refreshes Next routes", async () => {
    mount();
    PATCH.mockResolvedValue(ok({ [RHYME]: row("!!"), [SYNONYM]: row("b") }));

    const first = start(() => writer.write("user", "u1", { [RHYME]: "a" }));
    expect(shown("rhyme")).toBe("a");
    expect(writer.pending).toBe(true);
    await settle(200);
    const second = start(() => writer.write("user", "u1", { [SYNONYM]: "b" }));
    const third = start(() => writer.write("user", "u1", { [RHYME]: "c" }));
    await settle(299);
    expect(PATCH).not.toHaveBeenCalled();

    await settle(1);
    expect(PATCH).toHaveBeenCalledTimes(1);
    expect(sent().body).toEqual({ [RHYME]: "c", [SYNONYM]: "b" });
    expect(await Promise.all([first, second, third])).toEqual([
      "saved",
      "saved",
      "saved",
    ]);
    expect(shown("rhyme")).toBe("!!");
    expect(writer.pending).toBe(false);
    expect(routerRefresh).not.toHaveBeenCalled();
    expect(cacheRefresh).not.toHaveBeenCalled();
  });

  it("serialises requests per target and separates different scopes into distinct requests", async () => {
    mount();
    let answer!: (result: Result) => void;
    PATCH.mockImplementationOnce(
      () => new Promise<Result>((resolve) => (answer = resolve))
    );
    PATCH.mockResolvedValue(ok({ [RHYME]: row("b") }));

    start(() => writer.write("user", "u1", { [RHYME]: "a" }));
    start(() => writer.write("instance", "instance", { [SYNONYM]: "=" }));
    await settle();
    expect(PATCH).toHaveBeenCalledTimes(2);

    start(() => writer.write("user", "u1", { [RHYME]: "b" }));
    await settle();
    expect(PATCH).toHaveBeenCalledTimes(2);

    await act(async () => answer(ok({ [RHYME]: row("a") })));
    await settle(1);
    expect(PATCH).toHaveBeenCalledTimes(3);
    expect(shown("rhyme")).toBe("b");
  });

  it("rolls back optimistic values and <html> attributes on server refusal or network error", async () => {
    mount(read({ [RHYME]: "!", [DENSITY]: "comfortable" }));
    PATCH.mockResolvedValueOnce(refused(409, "setting_locked"));

    const outcome = start(() =>
      writer.write("user", "u1", { [RHYME]: "?", [DENSITY]: "compact" })
    );
    expect(shown("rhyme")).toBe("?");
    expect(html().getAttribute("data-density")).toBe("compact");

    await settle();
    expect(shown("rhyme")).toBe("!");
    expect(html().getAttribute("data-density")).toBe("comfortable");
    expect(await outcome).toMatchObject({
      status: 409,
      code: "setting_locked",
      keys: [RHYME, DENSITY],
    });

    PATCH.mockRejectedValueOnce(new TypeError("fetch failed"));
    const networkFail = start(() =>
      writer.write("user", "u1", { [RHYME]: "?" })
    );
    await settle();
    expect(shown("rhyme")).toBe("!");
    expect(await networkFail).toBeInstanceOf(SettingsWriteError);
  });

  it("keeps a newer write to a key when an earlier in-flight write is refused", async () => {
    mount(read({ [RHYME]: "!" }));
    let answer!: (result: Result) => void;
    PATCH.mockImplementationOnce(
      () => new Promise<Result>((resolve) => (answer = resolve))
    );
    PATCH.mockResolvedValue(ok({ [RHYME]: row("b") }));

    const first = start(() => writer.write("user", "u1", { [RHYME]: "a" }));
    await settle();
    start(() => writer.write("user", "u1", { [RHYME]: "b" }));
    await act(async () => answer(refused(400, "invalid_request")));

    expect(shown("rhyme")).toBe("b");
    expect(await first).toBeInstanceOf(SettingsWriteError);
  });

  it("waits for the server on lower-scope writes and cleared keys before updating display", async () => {
    mount(read({ [RHYME]: "!" }));
    PATCH.mockResolvedValueOnce(ok({ [RHYME]: row("!") }));
    start(() => writer.write("instance", "instance", { [RHYME]: "?" }));
    expect(shown("rhyme")).toBe("!");
    await settle();

    PATCH.mockResolvedValueOnce(ok({ [RHYME]: row("\\") }));
    start(() => writer.write("user", "u1", { [RHYME]: "?" }));
    start(() => writer.write("user", "u1", { reset: [RHYME] }));
    expect(shown("rhyme")).toBe("!");
    await settle();
    expect(sent(1).body).toEqual({ reset: [RHYME] });
    expect(shown("rhyme")).toBe("\\");
  });

  it("rejects writes with 401 when signed out or outside a provider", async () => {
    const writes: UserSettingsWriteFn[] = [];
    function CaptureUserWrite() {
      writes.push(useUserSettingsWrite());
      return null;
    }
    render(
      <SettingsProvider initial={read()} userId={null}>
        <CaptureUserWrite />
      </SettingsProvider>
    );

    const signedOutErr = await start(() => writes.at(-1)!({ [RHYME]: "!" }));
    expect(signedOutErr).toMatchObject({ status: 401 });

    const { result } = renderHook(() => useSettingsWrite());
    const outsideErr = await result.current
      .write("user", "u1", { [RHYME]: "!" })
      .catch((e: unknown) => e);
    expect(outsideErr).toMatchObject({ status: 401 });
    expect(PATCH).not.toHaveBeenCalled();
  });
});

describe("nested project provider and refresh", () => {
  const tree = (showProject: boolean, projectValues = read({}, "p5")) => (
    <SettingsProvider initial={read({ [DENSITY]: "comfortable" })} userId="u1">
      <Probe id="outer" setting={RHYME} />
      <Probe id="outer-layout" setting={LAYOUT} />
      {showProject && (
        <SettingsProvider initial={projectValues} projectId={5}>
          <Probe id="inner" setting={RHYME} />
          <Probe id="inner-layout" setting={LAYOUT} />
          <CaptureWrite />
        </SettingsProvider>
      )}
    </SettingsProvider>
  );

  it("paints project <html> attributes on mount and restores outer attributes on unmount", () => {
    const view = render(tree(true, read({ [DENSITY]: "compact" }, "p5")));
    expect(html().getAttribute("data-density")).toBe("compact");

    view.rerender(tree(false));
    expect(html().getAttribute("data-density")).toBe("comfortable");
  });

  it("propagates personal writes to the outer provider and isolates project writes per projectId", async () => {
    const view = render(tree(true));
    PATCH.mockResolvedValueOnce(ok({ [RHYME]: row("!") }));
    GET.mockResolvedValueOnce(
      ok({ values: { [RHYME]: "!", [LAYOUT]: "grid" }, version: "p5-2" })
    );

    start(() => writer.write("user", "u1", { [RHYME]: "!" }));
    expect(shown("inner")).toBe("!");
    expect(shown("outer")).toBe("!");
    await settle();
    expect(GET).toHaveBeenCalledTimes(1);

    PATCH.mockResolvedValueOnce(ok({ [LAYOUT]: row("list") }));
    start(() => writer.write("project", 5, { [LAYOUT]: "list" }));
    await settle();
    expect(shown("inner-layout")).toBe("list");
    expect(shown("outer-layout")).toBe("grid");

    PATCH.mockResolvedValueOnce(ok({ [LAYOUT]: row("board") }));
    start(() => writer.write("project", 7, { [LAYOUT]: "board" }));
    await settle();
    expect(shown("inner-layout")).toBe("list");

    view.rerender(tree(false));
    expect(shown("outer")).toBe("!");
  });

  it("useSettingsRefresh re-reads nested and ancestor providers and retains current values on failure", async () => {
    const refreshes: (() => Promise<void>)[] = [];
    function CaptureRefresh() {
      refreshes.push(useSettingsRefresh());
      return null;
    }
    render(
      <SettingsProvider initial={read()}>
        <Probe id="outer" setting={RHYME} />
        <SettingsProvider initial={read({}, "p5")} projectId={5}>
          <Probe id="inner" setting={RHYME} />
          <CaptureRefresh />
        </SettingsProvider>
      </SettingsProvider>
    );

    GET.mockImplementation(async (_path, init) => {
      const project =
        (init as { params: { query: { project?: string } } }).params.query
          .project ?? "none";
      return ok({
        values: { [RHYME]: project === "5" ? "#" : "!" },
        version: `${project}-2`,
      });
    });

    await act(() => refreshes.at(-1)!());
    expect(shown("outer")).toBe("!");
    expect(shown("inner")).toBe("#");

    GET.mockResolvedValue(refused(500, "internal"));
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    await act(() => refreshes.at(-1)!());
    expect(shown("inner")).toBe("#");
    warn.mockRestore();
  });
});
